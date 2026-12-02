# Workplan: Identity Sweep Slice B1/B2, the `/api/agents` Family Takes the Caller From the Session

> **Last Updated**: 2026-11-30

**Developer:** Dev
**Requirement:** Task list items **B1** and **B2** of [IDENTITY_SWEEP_WORKPLAN.md](/docs/workplans/IDENTITY_SWEEP_WORKPLAN.md) (Slice B), inventory rows 1–9 and row 40.
**Branch:** not yet created for this slice. The code was written, uncommitted, in a shared worktree whose checked-out branch belongs to another change (DV-1). The RM creates the `fix/...` branch and commits only this slice's files onto it.
**Baseline read:** `5adc6b99`. Every file:line in §1 to §14 is on that commit.
**Date:** 2026-11-30
**Status:** **Code Approved for QA** 2026-11-30. SA approved the workplan with conditions C-1 to C-9; the user answered U-1 to U-4 (§15); SA code review APPROVED WITH CONDITIONS (RC-1 to RC-4, all at commit time). **QA PASS** 2026-11-30 (no bugs; see [QA Testing Report](#qa-testing-report)). See [Implementation Notes](#implementation-notes) and [SA Code Review](#sa-code-review-2026-11-30).

## Overview

Six API routes in the `/api/agents` family decide who the caller is by reading an `x-user-id`
request header. They never consult the session: the header value is trusted as the caller's
identity, and four of the six read or write through a service-role client that bypasses row-level security.
This slice makes every one of them take the caller from the session cookie only, enforces
ownership with `.eq('user_id', user.id)` through the existing repositories, adds Zod on their inputs,
and deletes all seven local copies of the `getUserIdFromRequest` helper. One of the seven is dead
code in `agents/[id]/route.ts` (B2). Three of the nine routes the sweep listed are no longer in the
tree: RLS slice 2c-1 deleted them on 2026-10-14. While re-verifying the family, one more route was
found that has no session check before a service-role read (`agents/[id]/execution-status`).
It is a different defect class and is put to SA and the user rather than folded in silently.

## Table of Contents

- [1. Scope](#1-scope)
- [2. Re-verified inventory](#2-re-verified-inventory)
- [3. Callers](#3-callers)
- [4. Design](#4-design)
- [5. Per-route fix](#5-per-route-fix)
- [6. Files to create / modify](#6-files-to-create--modify)
- [7. Tests](#7-tests)
- [8. Verification plan](#8-verification-plan)
- [9. Risks and rollback](#9-risks-and-rollback)
- [10. Not in this slice](#10-not-in-this-slice)
- [11. Follow-ups found](#11-follow-ups-found)
- [12. Task list](#12-task-list)
- [13. Open questions for SA](#13-open-questions-for-sa)
- [14. Decisions for the user](#14-decisions-for-the-user)
- [15. The user's decisions (2026-11-30)](#15-the-users-decisions-2026-11-30)
- [Implementation Notes](#implementation-notes)
- [SA Review Notes](#sa-review-notes)
- [QA Testing Report](#qa-testing-report)
- [Commit Info](#commit-info)
- [Change History](#change-history)

---

## 1. Scope

| In | Detail |
|---|---|
| **B1** | Gate the six surviving routes: `agents` GET, `agents/[id]/executions` GET, `agents/[id]/intensity` GET, `agents/[id]/memory/count` GET, `agents/[id]/status` POST, `agents/[id]/duplicate` POST. Delete their six local `getUserIdFromRequest` copies. One identity-lock suite per route. |
| **B2** | Delete the dead `getUserIdFromRequest` in `agents/[id]/route.ts`. No behaviour change. |
| Source guard | One source-level check that nothing under `app/api/agents/**` or `app/api/shared-agents/**` reads a user id from a header, a query string or a body. |
| Status line | One line in `IDENTITY_SWEEP_WORKPLAN.md` pointing here, added with Edit. |

**Phase being fixed (CLAUDE.md rule 8):** none of the V6 phases. This is the HTTP boundary of the
agents API. No file in `lib/pilot/` or `lib/agentkit/` is touched. `lib/pilot/WorkflowPilot.ts` is
being edited by another Developer in the same worktree and is out of bounds for this slice.

---

## 2. Re-verified inventory

Method: `git ls-files app/api/agents app/api/shared-agents`, every file read in full, then a
multi-line scan of the whole family for four shapes. The shapes are a header read whose name
contains "user id", destructuring `userId`/`user_id` out of a parsed body (including the
multi-line form SA recorded as RF1), a `<body>.userId` property read, and
`searchParams.get('userId' | 'user_id')`.

**Scan result (11 files):** 7 header reads, 7 helper declarations, 0 body reads, 0 multi-line
destructures, 0 query reads. `app/api/shared-agents/` does not exist.

### 2.1 Sweep rows 1–9 and 40

`SR` = service-role client (RLS bypassed). Line numbers on `5adc6b99`.

| Row | Route | Methods | Identity today | DB access | State |
|---|---|---|---|---|---|
| 1 | `app/api/agents/route.ts` | GET | `x-user-id` via local helper `:12-25`. The bearer branch is an empty stub | `agentRepository.findAllByUser(userId, …)` `:49-52`. The singleton defaults to `supabaseServer` (**SR**, `AgentRepository.ts:55`). `.eq('user_id', userId)` present, but `userId` is the header value | **Open.** 2 `console.*` |
| 2 | `app/api/agents/[id]/duplicate/route.ts` | POST | header helper `:10-14` | `agentRepository.duplicate(agentId, userId)` `:40`, **SR**: `findById(.eq user_id)` then `insert({ user_id: userId, … })` (`AgentRepository.ts:800-838`). The `agents` BEFORE INSERT trigger `auto_set_agent_org_id` keys on `NEW.user_id`. A not-owned id fails inside the repository and returns **500 with the raw `error.message`** (`:45`) | **Open.** Write |
| 3 | `app/api/agents/[id]/executions/route.ts` | GET | header helper `:15-19` | `new AgentRepository(supabaseServer).findById(agentId, userId)` `:48` (**SR**, scoped). `new ExecutionRepository(supabaseServer).findByAgentId(agentId)` `:59` (by agent). Direct `supabaseServer` reads of `execution_metrics` `:82-85` and `token_usage` `:135-138`, by ids from the owned executions | **Open** |
| 4 | `app/api/agents/[id]/intensity/route.ts` | GET | header helper `:30-43` | Module-level inline **SR** `createClient` `:24-27`. `agents` by `id` only `:66-70`, then an in-code `agent.user_id !== userId` → **403** `:76-78`. `agent_intensity_metrics` select `:82-86` and **INSERT** with `user_id: userId` `:94-102`. `token_usage` by `agent_id` `:160-164`. `AISConfigService` / `SystemConfigService` reads with the same client | **Open.** Write on first view. 4 `console.*` |
| 5 | `app/api/agents/[id]/memory/count/route.ts` | GET | header helper `:11-15` | `agentRepository.findById(agentId, userId)` `:41` (**SR**, scoped). `createServerSupabaseClient()` (**SR**) count of `agent_memories` by `agent_id` `:52-56` | **Open** |
| 6 | `app/api/agents/[id]/metrics/route.ts` | — | — | — | **Deleted** in `aefbdd6f` (2026-10-14, RLS slice 2c-1). Pinned by `lib/repositories/__tests__/anon-default-repositories.guard.test.ts` (c) CR-4 |
| 7 | `app/api/agents/[id]/status/route.ts` | POST | header helper `:11-15` | Module `new AgentRepository()` `:9` (**SR** default). Body `{ status }` checked by hand `:40-49`. `pause` / `activate(agentId, userId)` `:54-56` → `updateStatus`: `findById` + `update(.eq user_id)`. A not-owned id or an invalid transition returns **500 with the raw message** `:61` | **Open.** Write |
| 8 | `app/api/shared-agents/route.ts` | — | — | — | **Deleted** in `aefbdd6f`. Pinned by the same guard, (c) |
| 9 | `app/api/shared-agents/exists/route.ts` | — | — | — | **Deleted** in `aefbdd6f`. Pinned by the same guard, (c) |
| 40 | `app/api/agents/[id]/route.ts` | GET, PUT, DELETE | Helper declared `:15-29`, **zero call sites**. GET `:32`, PUT `:143` and DELETE `:450` each use `createAuthenticatedServerClient().auth.getUser()` | GET reads with the cookie client (RLS). PUT and DELETE write through the module **SR** client `:10-13` with `.eq('user_id', userId)` from the session | **Safe; dead helper.** 51 `console.*` |

**Drift from the sweep inventory:** rows 6, 8 and 9 are gone, and with them three helper copies.
So B1 deletes **six** copies, not nine, and B2 deletes the seventh. Line numbers in row 40 moved
(GET `:41` → `:32`, PUT `:152` → `:143`, DELETE `:459` → `:450`). Since the sweep, the only commits
touching this tree are `aefbdd6f` (the deletions) and `4f0f8395` (one env-variable rename in
`execution-status`). No route was added.

### 2.2 The other four routes in the family (not in the sweep inventory)

| Route | Methods | Identity | Verdict |
|---|---|---|---|
| `agents/[id]/fix-hardcode` | POST | session (`createAuthenticatedServerClient`, `:32-35`), writes `.eq('user_id', user.id)` | Safe |
| `agents/[id]/repair-hardcode` | POST | session (`:39-42`), `.eq('user_id', user.id)` | Safe |
| `agents/[id]/insights` | PATCH | session (`:23-27`), owner check `.eq('user_id', user.id)` `:51` | Safe |
| `agents/[id]/execution-status` | GET | **none at all** | **New finding — see below** |

**New finding, `agents/[id]/execution-status`. Severity: High (proposed; SA to confirm).** The
handler has no session check. It builds an inline service-role client (`:14-17`), reads the agent
by id with no owner filter (`:20-24`), and returns full `agent_executions` rows (`select('*')` in
`lib/database/executionHelpers.ts:140-142, 153-155`) for that agent's running and latest runs, plus
five recent rows under a `debug` key (`:39-44`, `:75-78`). It therefore never confirms that the
caller owns the agent whose run records it returns. It is
the resource-id class (sweep Q8), not the request-identity class. That is why the sweep's filter
did not list it. Its only caller is `lib/hooks/useAgentExecution.ts:29`, a same-origin browser fetch.
It is not tracked as a hole anywhere: `RLS_DISABLED_TABLES_SLICE2C_WORKPLAN.md:408` lists it only
as a service-role reader. **Put to SA (Q-7) and the user (U-2).** It is not in this slice unless
both say yes.

---

## 3. Callers

### 3.1 Every in-repo caller

Searched `app`, `components`, `lib`, `hooks`, `scripts` and `archive` for each path, for the
`agentApi` methods, for `fetch(\`/api/${…}\`)` dispatchers (one exists, `app/test-plugins-v2/page.tsx:1423`,
and its service list holds no agents route), and for direct imports of the handlers (none).

| Route | Caller | file:line | Kind | Sends |
|---|---|---|---|---|
| `agents` GET | `/test-plugins-v2` "Load agents" | `app/test-plugins-v2/page.tsx:2256` | browser, admin-gated page (`app/test-plugins-v2/layout.tsx:30`) | cookie, `x-user-id: <User ID box>`, an unused `?user_id=` |
| `executions` | `agentApi.getExecutions` | `lib/client/agent-api.ts:232-236` ← `app/v2/agents/[id]/page.tsx:338, :467` | browser | cookie, `x-user-id` |
| `executions` | intensity card poll | `components/v2/agents/AgentIntensityCardV2.tsx:38` | browser | cookie, `x-user-id` |
| `intensity` | agent page | `app/v2/agents/[id]/page.tsx:344` | browser | cookie, `x-user-id` |
| `intensity` | intensity card | `components/v2/agents/AgentIntensityCardV2.tsx:85` | browser | cookie, `x-user-id` |
| `intensity` | legacy card | `components/agents/AgentIntensityCard.tsx:50` ← `app/(protected)/agents/[id]/page.tsx:13` | browser | cookie, `x-user-id` |
| `intensity` | legacy page | `app/(protected)/agents/[id]/page.tsx:470` | browser | cookie, `x-user-id` |
| `intensity` | dev script | `scripts/test-api-endpoint-weights.ts:79, :140` | **node, header only** | `x-user-id` only |
| `memory/count` | `agentApi.getMemoryCount` | `lib/client/agent-api.ts:268` ← `app/v2/agents/[id]/page.tsx:673` | browser | cookie, `x-user-id` |
| `status` | `agentApi.updateStatus` | `lib/client/agent-api.ts:173` ← `app/v2/agents/[id]/page.tsx:1255` | browser | cookie, `x-user-id` |
| `duplicate` | `agentApi.duplicate` | `lib/client/agent-api.ts:197` ← `app/v2/agents/[id]/page.tsx:1734` | browser | cookie, `x-user-id` |
| (`agents` POST) | dev script | `scripts/test-pilot-simple.ts:77` | node | no `POST` handler exists today; already answers 405. Unaffected |

### 3.2 Does the session cookie arrive? Yes

- The browser client is `createBrowserClient` from `@supabase/ssr` (`lib/supabaseClient.ts:4, :10`),
  which keeps the session in **cookies**. Every caller above is a same-origin `fetch` with no
  `credentials` override (no `credentials: 'omit'` anywhere in `app`, `components` or `lib/client`).
  The browser's default `same-origin` mode sends the cookie.
- **Direct evidence on the same client path:** `agentApi.getById` and `agentApi.update` go through the
  same `getAuthHeaders` to `GET`/`PUT /api/agents/[id]`. Those handlers already read **only** the
  cookie (row 40), and the agent page works in production. So the cookie demonstrably arrives on
  this exact path today.
- **No caller is bearer-only.** `getAuthHeaders` adds `Authorization: Bearer` only when
  `localStorage['sb-auth-token']` holds a token (`lib/client/agent-api.ts:74-87`). Supabase never writes
  that key (`lib/client/auth-actions.ts:60-66` lists it as a legacy name), so the bearer is in practice
  never sent. No route in this family reads it either: the bearer branches are empty stubs.

### 3.3 Server-side callers: none in production

No cron, scheduler, queue worker, route or `lib/` module calls these routes. Two Node dev scripts do:

- `scripts/test-api-endpoint-weights.ts` "TEST 3" and "TEST 4" call `intensity` with only `x-user-id`.
  After the fix they receive 401. The script already treats any non-OK response as "SKIPPED (server
  may not be running)" (`:86`, `:147`), so it degrades, it does not crash. Recorded as follow-up FU-8.
- `scripts/test-pilot-simple.ts:77` POSTs to `/api/agents`, which has no POST handler today. Unaffected.

### 3.4 Should the client stop sending `x-user-id`? Proposal: not in this slice

| Option | What | For | Against |
|---|---|---|---|
| **A (recommended)** | Leave every client send in place. File FU-5 to retire the header, the `userId` arguments it needs and the dead localStorage bearer, across the client | The precedent of PR #80, #82 and sweep Slice 0, recorded in the sweep's non-goals: once the server ignores it, the header is inert, and removing it is a second change that can be reverted on its own. The client sends `x-user-id` to ~20 other routes too, so removing it from one family does not retire the pattern | A header nothing reads stays on the wire for now |
| B-narrow | Drop `x-user-id` from `getAuthHeaders` (`lib/client/agent-api.ts:64-68`) only. One file with zero `console.*`, covering status, duplicate, executions, memory/count and the `[id]` calls | Removes the dead header from the main helper | The 5 direct `fetch` sends stay. `getAuthHeaders`'s `userId` argument and every `agentApi` method's `userId` parameter become unused, so either they carry a comment or 14 call sites in `app/v2/agents/[id]/page.tsx` change |
| B-full | Also remove the 5 direct sends | Complete for this family | Touches `app/(protected)/agents/[id]/page.tsx` (24 `console.*`) and `components/agents/AgentIntensityCard.tsx` (11). CLAUDE.md § Logging then requires converting 35 more calls in two legacy UI files, roughly doubling the diff for no security gain |

SA rules (Q-5).

---

## 4. Design

### 4.1 The gate

Use **`getUser()` from `@/lib/auth`**, as the `new-api-route` skill (the source of truth) and every
sweep Slice 0 route do:

```typescript
const user = await getUser();
if (!user) {
  return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
}
```

- It is the **first work in the handler**: after the correlation id and logger child, before
  `await params`, before any Zod parse, before `request.json()`, and before any client or
  repository call.
- `@/lib/auth`'s `getUser` validates the cookie with the auth server, fails closed (returns `null` on
  an auth error or no cookie; a verification that *throws* propagates, so the gate sits inside the
  handler's `try` and becomes the generic 500, SA C-1), and caches per session for 30 s with in-flight dedup. That matters here because the
  agent page fires `executions`, `intensity`, `memory/count` and `[id]` **at once**
  (`app/v2/agents/[id]/page.tsx:335-345`).
- The `app/api/run-agent/route.ts:81-86` shape (`createAuthenticatedServerClient` + `auth.getUser()`)
  is equivalent in effect but uncached. Choosing the skill's form is put to SA as Q-1.
- `userId` is `user.id`. No header, query or body id is read, not even as a fallback, and none is logged.

### 4.2 Ownership

| Route | How the session user is bound to the data |
|---|---|
| `agents` GET | `agentRepository.findAllByUser(user.id, …)`. The repository adds `.eq('user_id', …)` |
| `executions`, `memory/count` | **Parent pre-check** (`tenant-isolation-guard` Step 2): `agentRepository.findById(agentId, user.id)`, fail closed on `!data` → 404. Child reads by `agent_id` / execution ids are then scoped through the owned parent |
| `intensity` | Same pre-check, **replacing** the id-only select + in-code compare. The insert into `agent_intensity_metrics` sets `user_id: user.id` and `agent_id` from the checked agent |
| `status`, `duplicate` | Pre-check in the route (`findById(agentId, user.id)`, `!data` → 404) **before** the mutating call, then `pause` / `activate` / `duplicate(agentId, user.id)`, which re-scope by `.eq('user_id')`. The payloads are already explicit allow-lists in the repository (`AgentRepository.ts:623-636, 815-823`), so no caller value reaches them |

A not-owned agent and a missing agent both return **404 `{ success: false, error: 'Agent not
found' }`**. Neither route says which. The extra read in `status` / `duplicate` is one indexed
primary-key lookup. The alternative, mapping a PostgREST `PGRST116` out of the repository's error,
is fragile (Q-2).

### 4.3 Validation (rule 2)

Inline Zod schemas in each route file, the `new-api-route` shape. Parsed **after** the gate.

| Route | Input | Schema | Change for a caller |
|---|---|---|---|
| all `[id]` routes | `params.id` | `z.string().uuid()` → 400 `Invalid agent id` | Non-UUID was a 404 or a 500 before. No in-repo caller sends one |
| `agents` GET | `?status`, `?includeInactive` | `status: z.enum(['draft','active','inactive','deleted','archived']).optional()` (the `AgentStatus` union, `lib/repositories/types.ts:21`); `includeInactive: booleanParam(false)` (`lib/validation/booleanParam.ts`, the shared helper) | An unknown status is 400 instead of an empty list. `booleanParam` also accepts `1`/`yes` as true. The only caller sends neither parameter |
| `executions` | `?limit`, `?includeTokens` | `limit: z.coerce.number().int().positive().max(1000).optional()`; `includeTokens: booleanParam(false)` | A malformed `limit` is 400 instead of being ignored. Callers send `limit=1` or nothing |
| `status` | body | `z.object({ status: z.enum(['active','inactive']) })`; a body that is not JSON → 400 | Same 400 message as today for a bad value. Malformed JSON was a 500 |

### 4.4 Responses

- **Success shapes are unchanged** for all six routes: `{ success, agents }`, `{ success, executions }`,
  `{ success, count }`, `{ success, agent }` ×2, and intensity's **un-enveloped**
  `{ ...breakdown, routing_config }`. `AgentIntensityCardV2`, the agent page and the legacy card read
  that object directly.
- **Error bodies** become `{ success: false, error, details? }`, with `details` only under
  `process.env.NODE_ENV === 'development'`. That fixes four places that return raw internal text
  today: `duplicate:45`, `status:61`, and the dev-unguarded 401 `details` strings in `agents:37` and
  `intensity:57`. Intensity's bare `{ error }` bodies gain `success: false`.
- **Status codes that change:** intensity not-owned 403 → **404**; status/duplicate not-owned 500 →
  **404**; invalid ids → **400**. Every caller branches on `response.ok` / `data.success` only
  (`agent-api.ts:104, 181, 204, 243, 275`; `AgentIntensityCardV2.tsx:91`;
  `AgentIntensityCard.tsx:58`; `(protected)/agents/[id]/page.tsx:477`) and the agent page reads
  intensity optionally (`page.tsx:421`). No UI displays the error text: status and duplicate failures
  are only logged (`page.tsx:1263, 1737`).

### 4.5 Logging (rule 3)

The six rewritten handlers use `createLogger` + `logger.child({ correlationId })`, with `userId:
user.id` added **after** the gate (the current code logs the unverified header value as `userId`
before checking anything). `agents/route.ts` (2 `console.*`) and `intensity/route.ts` (4) are
non-compliant today; converting them is part of rewriting those handlers. Intensity's debug line
that dumps every creation-token record becomes a count at `debug`. `agents/[id]/route.ts` (51
`console.*`) is touched only to delete the dead helper; its conversion is put to the user as U-1 per
CLAUDE.md § Logging.

### 4.6 Repository moves (rule 1): one reuse, the rest deferred

| Direct call | Existing repository method? | Proposal |
|---|---|---|
| `executions` → `token_usage` `:135-138` | **Yes:** `ExecutionRepository.getTokenUsageByExecutionIds` (`ExecutionRepository.ts:115-145`), same columns, same filter | **Move now.** The route already holds an `ExecutionRepository(supabaseServer)`. Behaviour identical |
| `executions` → `execution_metrics` `:82-85` | No (no repository references the table) | Follow-up FU-2 |
| `memory/count` → `agent_memories` `:52-56` | No. `MemoryRepository.countByAgentId` counts **`run_memories`**, a different table | Follow-up FU-2. Swapping would change what the number means |
| `intensity` → `agents` select `:66-70` | **Yes:** `agentRepository.findById` | **Move now** (it is the ownership pre-check, §4.2). It excludes soft-deleted agents, so a deleted agent's intensity becomes 404 |
| `intensity` → `agent_intensity_metrics`, `token_usage` by agent | `AgentMetricsRepository.findByAgentId` selects 6 columns, not the row the breakdown needs; no insert method | Follow-up FU-2 |
| `intensity` module client `:24-27` | — | **Swap the inline `createClient(URL, SERVICE_ROLE_KEY)` for the `supabaseServer` import** (Q-3). Same role, one shared definition with the bounded fetch, and a clean test seam (`jest.mock('@/lib/supabaseServer')`) |

Service role stays deliberate in every route. The cookie client would add RLS as a second line,
but whether owner policies exist on `agent_intensity_metrics`, `agent_memories`, `execution_metrics`
and `token_usage` is not established, and the RLS slices own that question. Each route header gets
one comment stating that RLS is bypassed and that the pre-check is the boundary (CLAUDE.md Security
Rules: document intentional service-role use).

---

## 5. Per-route fix

| Route | Change |
|---|---|
| `agents/route.ts` | Delete helper `:11-25`. Gate. Zod on the query. `findAllByUser(user.id, …)`. Pino + correlationId. Update the `force-dynamic` comment: the route now reads the session cookie, not a header |
| `[id]/duplicate` | Delete helper. Gate before `await params`. Uuid param. Pre-check → 404. `duplicate(agentId, user.id)`. 500 body without raw text |
| `[id]/executions` | Delete helper. Gate. Uuid param + query Zod. Pre-check stays (`findById(agentId, user.id)`). `token_usage` via `executionRepository.getTokenUsageByExecutionIds`. `execution_metrics` unchanged (FU-2) |
| `[id]/intensity` | Delete helper. `supabaseServer` import replaces the inline client. Gate. Uuid param. Ownership via `agentRepository.findById(agentId, user.id)`, 404 on `!data` (replaces id-only select + 403). Insert uses `user.id`. Error envelope + Pino. `buildIntensityBreakdown` unchanged apart from its 3 log lines |
| `[id]/memory/count` | Delete helper. Gate. Uuid param. Pre-check with `user.id`. Count unchanged (FU-2) |
| `[id]/status` | Delete helper. Gate before `await params` and before `request.json()`. Uuid param. Zod body (malformed JSON → 400). Pre-check → 404. `pause` / `activate(agentId, user.id)`. 500 body without raw text |
| `[id]/route.ts` (B2) | Delete `getUserIdFromRequest` `:15-29` and nothing else. The `NextRequest` import stays used by the three handlers |

---

## 6. Files to create / modify

| File | Action | Reason |
|---|---|---|
| `app/api/agents/route.ts` | modify | B1, row 1 |
| `app/api/agents/[id]/duplicate/route.ts` | modify | B1, row 2 |
| `app/api/agents/[id]/executions/route.ts` | modify | B1, row 3 |
| `app/api/agents/[id]/intensity/route.ts` | modify | B1, row 4 |
| `app/api/agents/[id]/memory/count/route.ts` | modify | B1, row 5 |
| `app/api/agents/[id]/status/route.ts` | modify | B1, row 7 |
| `app/api/agents/[id]/route.ts` | modify | B2, row 40 (plus the 51-call logging conversion only if the user says yes, U-1) |
| `app/api/agents/__tests__/auth.test.ts` | create | identity lock, row 1 |
| `app/api/agents/[id]/duplicate/__tests__/auth.test.ts` | create | identity lock, row 2 |
| `app/api/agents/[id]/executions/__tests__/auth.test.ts` | create | identity lock, row 3 |
| `app/api/agents/[id]/intensity/__tests__/auth.test.ts` | create | identity lock, row 4 |
| `app/api/agents/[id]/memory/count/__tests__/auth.test.ts` | create | identity lock, row 5 |
| `app/api/agents/[id]/status/__tests__/auth.test.ts` | create | identity lock, row 7 |
| `app/api/agents/__tests__/identitySource.guard.test.ts` | create | source guard (§7.2) |
| `docs/workplans/identity-sweep-slice-b1-agents-session-identity-workplan.md` | create | this document |
| `docs/workplans/IDENTITY_SWEEP_WORKPLAN.md` | modify (one line, Edit) | status pointer |
| *only if U-2 = yes:* `app/api/agents/[id]/execution-status/route.ts` + `__tests__/auth.test.ts` | modify / create | the new finding (§2.2) |

**No client file changes** under Option A. No migration, no flag, no `package.json` change, no repository change.

---

## 7. Tests

All Supabase access is mocked at its seam: `@/lib/auth` (`getUser`), `@/lib/repositories` /
`@/lib/repositories/AgentRepository` (the repository classes and singleton), `@/lib/supabaseServer`
(a chainable query-builder mock), and for intensity `@/lib/services/AISConfigService` and
`@/lib/services/SystemConfigService`. `tests/jest-no-network.ts` makes any real connection fail
the test. Ids are synthetic constants, `aaaaaaaa-…` for the session user and `bbbbbbbb-…` for
the other user.

### 7.1 Identity-lock suites (one per route)

The shape follows the merged Slice 0 suites (`app/api/test/analyze-prompt/__tests__/auth.test.ts`).
Every refusal asserts that **the data layer was never reached**, not only the status code.

| # | Case | Applies to |
|---|---|---|
| T1 | No session, other user's id in `x-user-id` → 401 `{ success:false, error:'Unauthorized' }`; no repository / Supabase method called | all 6 |
| T2 | No session, malformed or non-JSON body / non-UUID id → still **401** (gate precedes parsing) | all 6 (body for `status`; id for the `[id]` routes) |
| T3 | Session = A, header and query/body say B → every repository and `.eq()` call carries **A**; `JSON.stringify(mock.calls)` contains no B | all 6 |
| T4 | Happy path → 200, success shape unchanged (exact keys; intensity's un-enveloped breakdown + `routing_config`) | all 6 |
| T5 | Session = A, agent owned by B (`findById` → `{ data:null, error:PGRST116 }`) → **404**; for writes, `pause` / `activate` / `duplicate` / the metrics `insert` **never called** | 5 `[id]` routes |
| T6 | Session present, non-UUID id → 400; repository never called | 5 `[id]` routes |
| T7 | Bad input → 400: unknown `status` (list), bad `limit` (executions), bad body status / non-JSON (status) | 3 routes |
| T8 | Repository error → 500 whose body has no raw error text outside development | duplicate, status, list |
| T9 | `token_usage` comes through `getTokenUsageByExecutionIds`, not `supabaseServer.from('token_usage')` | executions |

### 7.2 Source guard

**File:** `app/api/agents/__tests__/identitySource.guard.test.ts` (new). Modelled on
`app/api/run-agent/__tests__/runAgentBoundary.guard.test.ts`. CRLF is normalised first (the known
Windows literal-newline trap), then comments are stripped with the shared `stripComments` from
`tests/helpers/source-scan.ts`. Strings are kept, because the header name **is** the evidence. No
second comment stripper is written (sweep guard condition G2).

| Rule | Fails when, in any `.ts` under `app/api/agents/**` or `app/api/shared-agents/**` (tests excluded) |
|---|---|
| S-1 | A `.get(` whose first argument is a string literal naming a user id, matched case-insensitively as `user[-_ ]?id`, **across newlines and any quote style**. This is sweep condition G3's widened shape, so `x-user-id`, `x-userid`, `X-User-Id` and `searchParams.get('user_id')` all fail |
| S-2 | `userId` / `user_id` is destructured from `await <x>.json()` or from a `body`/`json`/`payload` variable, **including the multi-line form** (SA's RF1 false-negative shape), or read as `<body>.userId` |
| S-3 | A function is declared whose name matches `/get\w*UserId/i` (the helper shape) |
| Floors | The scan read ≥ 10 route files, and the six B1 files plus `[id]/route.ts` are among them by path. A move or rename cannot make the guard pass by matching nothing |

**Proof it can fail:**

1. **In-suite fixtures.** Each of these must be flagged: the pre-fix helper verbatim; a multi-line
   `.get(\n  'x-user-id'\n)`; double-quote and template-literal forms; `x-userid`; the RF1 multi-line
   destructure; `body.userId`; `searchParams.get('userId')`. Each of these must **not** be flagged: the
   shape inside a `//` and a `/* */` comment; `headers.has('x-user-id')`; `.eq('user_id', user.id)`;
   `agent.user_id`; `insert({ user_id: user.id })`.
2. **Corpus mutation, by hand, recorded here** (sweep G8): reinstate
   `request.headers.get('x-user-id')` in one real route and confirm the guard goes red with S-1 naming
   the file. Restore from a byte backup and confirm the md5 is unchanged.
3. **Per-route mutation, by hand, recorded here:** in each of the six routes, put the pre-fix
   identity line back in place of the gate. Confirm the route's suite goes red (T1/T3 at minimum).
   Restore and check the md5.

When the sweep's Slice A repo-wide guard lands, this per-family guard is subsumed. It is kept
small so that it is cheap to delete then (Q-8).

### 7.3 Existing suites that must stay green

`lib/repositories/__tests__/anon-default-repositories.guard.test.ts` (pins rows 6, 8, 9 deleted),
`lib/__tests__/envConfigHardening.guard.test.ts` (no retired env reader; affected by the intensity
client swap), and the admin authz guard pair (`npm run test:authz-guard`).

---

## 8. Verification plan

A second Developer is editing `lib/pilot/WorkflowPilot.ts` in this worktree, so whole-repo totals
taken here include their work. Every comparison is therefore made against a **`git archive 5adc6b99`
baseline extracted into the scratchpad** (the sweep QA's method; it needs no stash), and every
`tsc` / lint result is filtered to the files of this slice.

| # | Check | Pass when |
|---|---|---|
| V-1 | The 7 new suites | All green: `npx jest app/api/agents --ci` |
| V-2 | Mutation controls (§7.2, items 2–3) | Each mutation reddens its suite or the guard; every md5 restored byte-identical; recorded with the command and the failing test names |
| V-3 | Affected existing suites | §7.3 green, plus `app/api/run-agent` and the Slice 0 `__tests__` dirs |
| V-4 | Full gate | `npx jest --config jest.gate.config.js --ci`, failing-suite **set** diffed (sorted, de-duplicated) against the baseline. Allowed differences: the known F-9 Windows-only `publicEndpointsAreThrottled` failure, and the 11 quarantined suites plus `tests/plugins/integration-tests/`, which a Windows `.claude/worktrees` checkout runs anyway. Check with `--listTests` |
| V-5 | `npm run test:authz-guard` | Green |
| V-6 | Typecheck | Delete `.next/types` first, then `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit`. **0 errors in any touched file** (grep by path). Confirm the run printed diagnostics or a clean exit and no V8 OOM stack trace, because an OOM reads as "clean" to a grep |
| V-7 | `npm run build` | Exit 0; all six routes still emit as dynamic (ƒ) |
| V-8 | `npm run lint:hooks` | Clean |
| V-9 | ESLint on changed files | 0 errors; no warning on a line this slice wrote |
| V-10 | `console.*` in touched route files | 0 in the six B1 files; `[id]/route.ts` per U-1 |

**Manual, needs a signed-in session (for the user / QA):**

1. Open one of your own agents at `/v2/agents/<id>`. The page loads, execution history shows, the
   AIS/intensity card has numbers, and the memory count shows.
2. Pause the agent, reload, and confirm it stays paused. Re-activate it.
3. Duplicate the agent. You land on the copy, named "(Copy)", in draft.
4. If the legacy `/agents/<id>` page is still in use, its intensity card loads.
5. On `/test-plugins-v2` (admin), "Load agents" lists your own agents.
6. Signed in as a second test account, open the first account's agent page. You see "not found"
   and none of its data.
7. Signed out, request `/api/agents` in the browser. You get a 401 JSON body with no data.

---

## 9. Risks and rollback

| Risk | Likelihood | Mitigation |
|---|---|---|
| A caller relied on the header without a cookie | Low | §3: every production caller is a same-origin browser fetch, and the `[id]` sibling already proves the cookie arrives on this client path |
| A dev script loses intensity TESTs 3 and 4 | Certain, harmless | It already prints "SKIPPED" on a non-OK response. FU-8 |
| Status-code changes break a caller | Low | §4.4: every caller branches on `ok` / `success` only; none displays the text |
| A soft-deleted agent's intensity now 404s | Low | The UI does not open deleted agents. This is a consistency fix (every sibling already excludes deleted) |
| Admins lose "load another user's agents" on the test page | Certain if they used it | Put to the user (U-3). `GET /api/agents/[id]` on the same page is already session-only, so that view was already half-broken for other users' agents |
| `getUser` cache: a revoked session is accepted for up to 30 s | Existing, platform-wide | The same property holds on the 273 routes that use it. Nothing new |
| The other Developer's concurrent edits leak into the results | Medium | No file overlap. Baselines come from `git archive`, results are filtered by path, and RM commits only this slice's files |

**Rollback:** every route change is independent; reverting one file restores its prior behaviour.
The tests and guard are additive. No migration, flag, config or data change.

---

## 10. Not in this slice

| Item | Where it lives |
|---|---|
| Sweep rows 14–19 (`test/analyze-prompt` already gated in Slice 0; `generate/input-schema`; `v6/compile-workflow`; `v6/generate-semantic-grounded`; `website/booking/intake` POST) | Rest of Slice B |
| B6: the route-header comments on the five documented-public routes | Slice B |
| F16 closure in `security-followups-workplan.md` | Slice B (B8) |
| Slice A: the repo-wide `identity-surface` guard, `test:security-guards`, the CI workflow, CR1 | Slice A |
| QA-2 (approvals POST existence oracle), QA-3 (`plugins/fetch-options` validates before auth), CR3 | Slice B follow-ups |
| `agents/[id]/execution-status` | §2.2. In only if SA (Q-7) and the user (U-2) say yes |
| Client `x-user-id` removal | FU-5, unless SA picks Option B (Q-5) |

---

## 11. Follow-ups found

| # | Item | Severity |
|---|---|---|
| FU-1 | `agents/[id]/execution-status`: no session check before a service-role read of an agent's run records (§2.2), plus 7 `console.*` (SA recount; was 5) and a raw `details` on its 500 | High (if not folded in) |
| FU-2 | Rule 1: direct `supabaseServer` reads of `execution_metrics` (executions), `agent_memories` (memory/count), `agent_intensity_metrics` + `token_usage` (intensity). Needs repository methods | Low |
| FU-3 | `agents/[id]/route.ts` PUT: no Zod on the body; returns `scheduleError.message` unguarded (`:250`); `status` is writable directly, bypassing `STATUS_TRANSITIONS`; the module service-role client is undocumented | Medium |
| FU-4 | `status` and `duplicate` write no audit row (`AGENT_STATUS_CHANGED` exists in `lib/audit/events.ts:29`) | Low |
| FU-5 | Retire client `x-user-id` sends, the `userId` arguments that feed them, and the dead `sb-auth-token` bearer read in `lib/client/agent-api.ts` | Low |
| FU-6 | `executions` applies `limit` by slicing in memory after reading every run; `findByAgentId` already takes `limit` | Low (performance) |
| FU-7 | `status`: an invalid transition is a 500; it is a client error (409) | Low |
| FU-8 | `scripts/test-api-endpoint-weights.ts` TEST 3 and TEST 4 need a session or should be removed | Low |
| FU-9 | `memory/count` counts `agent_memories`; the rest of the app's memory features use `run_memories`. Confirm which one the page means | Informational |
| FU-10 | *(SA code review)* No unit test pins `AgentRepository.findById`'s `.eq('user_id')`, which every `[id]` route's ownership check depends on. Add one test asserting the filter chain of `findById`, `findAllByUser`, `updateStatus` and `duplicate` | Medium. ✅ **Done in this slice** (DV-10): `lib/repositories/__tests__/AgentRepository.ownerFilters.test.ts`, mutation-proved |
| FU-11 | *(SA code review, existed before this slice)* `AgentIntensityCardV2`'s execution poll reads `data` from the `executions` response, which returns `executions`, so the poll never sees a new run | Low |

---

## 12. Task list

- [ ] T-0 RM creates the branch; Dev confirms with `git branch --show-current` and records it above. *Not done: see DV-1. RM owns it at commit time.*
- [x] ✅ T-1 Baseline: `git archive 5adc6b99` into the scratchpad; record the full-gate failing set and the `tsc` result for the 7 route files
- [x] ✅ T-2 `agents/route.ts`: gate, Zod, Pino, helper deleted + suite
- [x] ✅ T-3 `[id]/executions`: gate, Zod, `getTokenUsageByExecutionIds`, helper deleted + suite
- [x] ✅ T-4 `[id]/memory/count`: gate, Zod, helper deleted + suite
- [x] ✅ T-5 `[id]/intensity`: `supabaseServer`, gate, repository pre-check, envelope, Pino, helper deleted + suite
- [x] ✅ T-6 `[id]/status`: gate, Zod, pre-check, helper deleted + suite
- [x] ✅ T-7 `[id]/duplicate`: gate, Zod, pre-check, helper deleted + suite
- [x] ✅ T-8 B2: dead helper deleted from `[id]/route.ts`
- [x] ✅ T-9 Source guard + fixtures
- [x] ✅ T-10 Mutation controls, recorded with commands and results
- [x] ✅ T-11 U-1 / U-2 work (both approved)
- [x] ✅ T-12 V-1 to V-10; results recorded in Implementation Notes
- [x] ✅ T-13 Status line in `IDENTITY_SWEEP_WORKPLAN.md` updated with the outcome (Edit only), plus the Q-8 line in Slice A's tasks (A13)

**Proposed commits for the RM** (one logical change each): (1) B1 routes + suites + guard;
(2) B2 dead helper; (3) the `[id]/route.ts` logging conversion, only if U-1 is yes; (4) the
`execution-status` gate, only if U-2 is yes; (5) the docs.

---

## 13. Open questions for SA

| # | Question | Dev's recommendation |
|---|---|---|
| Q-1 | Gate helper: `getUser()` from `@/lib/auth` (skill, Slice 0, cached) or `createAuthenticatedServerClient().auth.getUser()` (`run-agent`)? | `@/lib/auth`. Source of truth, and the agent page hits four of these routes at once |
| Q-2 | Not-owned on `status` / `duplicate`: route-level `findById` pre-check → 404 (one extra read), or map the repository's error? | Pre-check (`tenant-isolation-guard` Step 2) |
| Q-3 | Intensity: swap the inline service-role `createClient` for the `supabaseServer` import, and move ownership to `agentRepository.findById` (403 → 404; deleted agents now 404)? | Yes to both |
| Q-4 | Repository moves: only `token_usage` → `getTokenUsageByExecutionIds` now; `execution_metrics`, `agent_memories` and the intensity tables to FU-2? | Yes |
| Q-5 | Client `x-user-id`: Option A (leave, FU-5), B-narrow or B-full (§3.4)? | A |
| Q-6 | Zod strictness: malformed `status`, `limit` and ids become 400 where they were ignored, 404 or 500. And `booleanParam` for the two flags? | Accept both |
| Q-7 | `execution-status` (§2.2): fold in as its own commit (session gate + `findById(agentId, user.id)` pre-check, 404, drop the `debug` rows from the response), or leave it to a separate slice? | Fold in if the user agrees (U-2). Same family, same fix shape, about 30 lines + 1 suite |
| Q-8 | A per-family source guard in `app/api/agents/__tests__/` as an interim before Slice A's repo-wide guard. Acceptable, or not a new pattern you want? Precedent: `runAgentBoundary.guard.test.ts` | Accept; delete it when Slice A subsumes it |
| Q-9 | Dev-guarding the raw error text in `duplicate` / `status` 500 bodies inside a security slice | In scope: same handlers, same treatment as Slice 0 |

---

## 14. Decisions for the user

1. **Logging cleanup in one more file (U-1).** Deleting the unused helper means touching
   `agents/[id]/route.ts`, which has 51 old-style log lines. The project rule is to convert a file
   you touch. **Recommendation: yes, convert it, as its own separate commit,** so it can be reviewed
   and reverted on its own. The two other old-style files in this slice (6 lines in total) are
   converted as part of the fix.
2. **One more open route found (U-2).** The "is this agent running?" endpoint does not check who is
   asking before it returns an agent's recent run records. It is a different kind of
   gap from the one this slice closes, and it was not on the plan. **Recommendation: fix it in this
   slice as its own commit.** It is small and lives in the same folder. The alternative is a separate
   short slice straight after this one.
3. **Admin test page (U-3).** On `/test-plugins-v2`, typing another person's user id and pressing
   "Load agents" will show **your own** agents from now on. Opening another person's agent there
   already does not work. **Recommendation: accept.** If admins need to look at other users' agents,
   that should be a proper admin screen.
4. **Manual checks (U-4).** After the change, the seven signed-in checks in §8 need a real session.
   They take about five minutes.

---

## 15. The user's decisions (2026-11-30)

| # | Decision |
|---|---|
| **U-1** | **Yes.** Convert the 51 `console.*` calls in `app/api/agents/[id]/route.ts` to Pino, as a separate logical change. |
| **U-2** | **Yes.** Fix `agents/[id]/execution-status` in this slice, as its own logical change; C-9 applies. Do not delete `lib/hooks/useAgentExecution.ts`: it is a fixture for `lib/validation/__tests__/run-agent-schema.test.ts:38`. |
| **U-3** | **Accept** that "Load agents" on `/test-plugins-v2` shows the signed-in user's agents. |
| **U-4** | The signed-in checks are owed after the change. They are listed for the user under [Implementation Notes](#owed-signed-in-checks-u-4). |

---

## Implementation Notes

**Dev, 2026-11-30.** Written in a shared worktree, uncommitted, on top of `5adc6b99`. No file in
`lib/pilot/` was touched.

### C-7: live trigger check (done by the main session, read-only, dev project, 2026-11-30)

| Table | Trigger | When | Function | Keyed on |
|---|---|---|---|---|
| `agents` | `trigger_auto_set_agent_org_id` | BEFORE INSERT | `auto_set_agent_org_id()` | Sets `NEW.org_id` from `get_or_create_user_organization(NEW.user_id)` when `org_id` is null, so the row's `user_id` |
| `agents` | none on UPDATE | — | — | — |
| `agent_intensity_metrics` | `trigger_sync_agent_intensity` | AFTER INSERT OR UPDATE | `sync_agent_intensity_score()` | `UPDATE agents SET intensity_score, last_intensity_update WHERE id = NEW.agent_id`, so the row's `agent_id` |

**Conclusion:** both triggers are keyed on the columns the route sets from the session user
(`user_id`) and the ownership-checked agent (`agent_id`). No trigger writes to a row keyed on
anything else. C-7 passes.

### How each condition was met

| # | How |
|---|---|
| **C-1** | Every handler (six B1 routes plus `execution-status`) builds only the correlation id and the logger child, then `const user = await getUser()` from `@/lib/auth` is the first await, inside the `try`. `userId: user.id` is added to the logger child only after the gate. A thrown `getUser` becomes the generic 500 (tested on `agents` GET). No header, query or body value is read as identity or logged as one (T3 asserts the other user's id appears in no repository call, no `.from()` chain and no log call). |
| **C-2** | Every `[id]` route runs `findById(agentId, user.id)` and branches on `error \|\| !data` → 404 `{ success:false, error:'Agent not found' }` before any child read, write or `buildIntensityBreakdown`. The intensity insert is `{ ...DEFAULT_INTENSITY_METRICS, agent_id: agent.id, user_id: user.id }`, with `agent_id` from the checked row. Child reads use the checked row's `id`. |
| **C-3** | Each suite mocks the exact specifier its route imports: `status` mocks `@/lib/repositories/AgentRepository`; the others mock `@/lib/repositories`. Every suite also mocks `@/lib/supabaseServer`. T4 asserts the repository mocks were called with A; T5 asserts `findById` was called with `(agentId, A)`. |
| **C-4** | Intensity T10 (two cases): the insert payload equals the defaults plus `agent_id` = the checked id and `user_id` = A, and when the repository returns a row whose id differs from the request's, the row's id is written. Intensity T5 asserts no `.from()` at all (so neither `agent_intensity_metrics` nor `token_usage`) and no `AISConfigService` / `SystemConfigService` call. |
| **C-5** | S-1 flags any string literal whose content matches `/^x-.*user[-_ ]?id$/i`, anywhere in the file. Must-flag fixtures include `const H = 'x-user-id'; headers.get(H)` and `headers.has('x-user-id')`; the latter was removed from the must-not-flag list. The `.get(<user id literal>)` rule (S-1q) is kept for query reads. |
| **C-6** | Query schemas use Zod's default strip mode. `agents` T3 sends `?user_id=B` and `x-user-id: B` and asserts `findAllByUser` got A. |
| **C-7** | See the table above. |
| **C-8** | Route comments, test headers and these notes describe `execution-status` as a missing session check, with no request examples and no ids. |
| **C-9** | `execution-status`: C-1 gate, uuid param, `findById(agentId, user.id)` → 404 before any `agent_executions` read, the `debug` key and its extra read removed, its 7 `console.*` converted to Pino, the error envelope with `details` only in development. One suite (T1, T3+T4, T5, T6, plus the 500 envelope). The file is in the guard's required-file floor. |

### What changed, per route

| Route | Change |
|---|---|
| `agents` GET | Helper deleted. Session gate. Zod query (`status` enum, `includeInactive` via `booleanParam(false)`). Pino + correlation id (2 `console.*` gone). The 401 no longer carries a `details` string. |
| `[id]/duplicate` | Helper deleted. Gate before `await params`. Uuid param. Pre-check → 404. 500 body: fixed text, `details` only in development. |
| `[id]/executions` | Helper deleted. Gate. Uuid param + Zod query (`limit` 1–1000, `includeTokens` via `booleanParam(false)`). `token_usage` through `executionRepository.getTokenUsageByExecutionIds`. `execution_metrics` read unchanged (FU-2). |
| `[id]/intensity` | Helper and the inline service-role `createClient` deleted; `supabaseServer` import. Gate. Uuid param. Ownership via `agentRepository.findById` (403 → 404; a soft-deleted agent is now 404). Insert puts identity after the spread. Error bodies `{ success:false, error }` with no `details` at all (SA's optimisation note: the success payload has its own `details`). 4 `console.*` gone; the per-record dump became one `debug` line with a count. |
| `[id]/memory/count` | Helper deleted. Gate. Uuid param. Pre-check. Count unchanged (FU-2). |
| `[id]/status` | Helper deleted. Gate before `await params` and `request.json()`. Uuid param. Non-JSON body → 400. Zod body. Pre-check → 404. 500 body: fixed text, `details` only in development. |
| `[id]/route.ts` (B2) | The dead helper deleted, nothing else. |
| `[id]/route.ts` (U-1) | All 51 `console.*` converted to one module logger plus a per-handler `logger.child({ correlationId, method })`; `agentId`/`userId` join the child after the session check. Multi-line debug dumps became single structured `debug`/`info` lines. No response, status code or query changed. |
| `[id]/execution-status` (U-2) | See C-9. |

### Deviations

| # | Deviation | Why |
|---|---|---|
| **DV-1** | The code was written in a shared worktree whose checked-out branch belongs to another Developer's change. No `fix/...` branch exists for this slice yet (T-0 not done). | The main session directed the work there and forbade `git switch`. Nothing is committed. **The RM must create the slice branch and commit only the files listed under "Files" below**, never `lib/pilot/**` or `docs/workplans/workflowpilot-structured-logging-workplan.md`. |
| **DV-2** | `app/api/agents/[id]/route.ts` holds two logical changes (B2 and U-1) in one working copy. | Both are in the same file. The B2 hunk is the deletion of the helper block (16 lines after the module client) and nothing else; every other hunk in that file is U-1. The RM stages the B2 hunk alone for commit (2), then the rest for commit (3). Dev kept a B2-only patch and a U-1-on-top patch, verified to chain back to the working copy byte for byte, and can hand them over. |
| **DV-3** | Zod 400 bodies carry `details` (the flattened issues) only in development. | The `new-api-route` template returns them always; §4.4 of this plan says `details` only in development. The plan wins; the 400 still names the problem in `error`. |
| **DV-4** | `execution-status` now returns `isRunning` as a strict boolean; before it could be `null` when the helper returned no data. | `!!` on the same expression. The hook only tests it for truthiness. |
| **DV-5** | No shared test helper for the chainable Supabase mock; each suite carries its own. | `jest.config.js` collects every `.ts` under `__tests__/` as a suite, so a helper there would run as an empty suite. Putting one elsewhere would be a new test pattern. |
| **DV-6** | `IDENTITY_SWEEP_WORKPLAN.md` line 29: the local worktree path was removed while editing the B1 status line. | SA asked whoever next edits that doc to drop it, and the repo is public. |
| **DV-7** | S-1 matches SA's C-5 shape exactly (`^x-…`). A literal such as `'x_user_id'` used through a constant (no `.get(` on the literal) is not flagged. | Recorded as a residual for Slice A's repo-wide guard (A1), not widened here, to keep the interim guard to what SA ruled. `headers.get('x_user_id')` is still flagged by S-1q. |
| **DV-8** | Commit order: B2 first, then B1 with the guard (§12 had B1 first). | The guard scans `[id]/route.ts`, so a B1 commit that includes it is red until the B2 deletion is in. B2 first keeps every commit green. |
| **DV-9** | `npm run build` was run with placeholder values for the environment variables. | This worktree has no `.env.local`. Without one, "collect page data" fails on unrelated routes (`/api/admin/chat-usage`, then `/api/business-os/chat-v2`) that build a Supabase or OpenAI client at import. The placeholders were made from the key **names** only, with no real values; the flags were left unset so their defaults apply. No `/api/agents` route was involved in either failure. |
| **DV-10** | Added after SA's code review (finding F-1, FU-10): one repository unit test file, `lib/repositories/__tests__/AgentRepository.ownerFilters.test.ts`, 5 tests. It asserts that `findById` applies `.eq('id', id)` and `.eq('user_id', userId)` (plus `.neq('status','deleted')`); that `findAllByUser` applies `.eq('user_id')`; that `pause` → `updateStatus` reads and updates with both `id` and `user_id`; and that `duplicate` reads with both and inserts with the owner's `user_id`. The Supabase client is mocked at the constructor seam and `@/lib/supabaseServer` is mocked; there is no network access. `AgentRepository.ts` is unchanged. **Mutation:** SA's X7, removing `.eq('user_id', userId)` from `findById`, now turns 3 of the 5 tests red (`findById`, `updateStatus`, `duplicate`). Removing `.eq('id', id)` from `findById` also turns 3 of 5 red. After each mutation the file was restored with `cp`; `cmp` was identical, the md5 was unchanged before and after, `git diff` was clean, and the suite was green again (5/5). | SA asked for it before QA. It covers all four methods FU-10 names, not only `findById`, so FU-10 can be closed rather than left half done. Goes in RM commit (2) with the B1 routes, suites and guard. |
| **DV-11** | Added after QA (gaps E-1 and E-2), test-only, no route code changed. **E-1:** `execution-status` gets the T2 case the other six suites have: no session plus a non-UUID id gives 401 `{ success:false, error:'Unauthorized' }`, with no `findById` and no run-record read. **E-2:** the five `executions` T7 cases now run with `NODE_ENV=production` and assert the exact 400 body `{ success:false, error:'Invalid query parameters' }`, so `details` must be absent outside development. **Mutations:** QA's Q2 (id parsed before the session gate in `execution-status`) turns T2 red (1 of 6). QA's Q3 (`details` returned without the development guard in `executions`) turns all 5 T7 cases red (5 of 13). Both files were restored with `cp`; `cmp` was identical, the md5 was unchanged before and after, and the suites were green again. | QA asked for both before commit. The `execution-status` suite change goes in RM commit (4) and the `executions` suite change in commit (2). |
### Verification

| # | Check | Result |
|---|---|---|
| V-1 | `npx jest app/api/agents --ci` | **8 suites, 84 tests, all green** (7 route suites: 55 tests; guard: 29 tests) |
| V-2 | Mutation controls | 16 mutations, every one red, every file restored byte-identical (`cmp` + md5). Table below |
| V-3 | Affected existing suites: `anon-default-repositories.guard`, `envConfigHardening.guard`, `app/api/run-agent/**`, `app/api/run-agent-sandbox`, `app/api/test/**` (Slice 0), `run-agent-schema` (the hook fixture) | **8 suites, 309 tests, all green** |
| V-4 | Full gate, failing-suite set against the `5adc6b99` archive | Worktree: 33 suites failed of 2,202 (8 skipped). Archive: 26 failed of 2,171. Sorted, de-duplicated set diff: **no `app/api/agents` suite fails, and nothing this slice touches is involved.** Only in the worktree: the **11 quarantined suites** (all 11 entries of `.github/ci/jest-quarantine.json`, which a Windows `.claude/worktrees` checkout runs anyway), plus `PlanPurchase.render` and `PlanUpgrade.render`, which hit Jest's 5 s per-test timeout under full-gate load and **pass in isolation (123/123)**. Only in the archive: 6 suites that pass in the worktree (`tailwind-css-escape.guard`, `serverModulesStayServer.guard`, `BusinessDataExportRepository`, `bookingPaymentStatusReaders.guard`, `security-definer-surface.guard`, `jest-gate-check.g8`). They are artefacts of running from a `git archive` extract, not regressions. The worktree total also includes the other Developer's new `lib/pilot` guard |
| V-5 | `npm run test:authz-guard` | **2 suites, 203 tests, green** |
| V-6 | `tsc --noEmit` (`.next/types` deleted first, 8 GB heap) | Baseline archive **1,834** errors; worktree **1,834**. **0 in any `app/api/agents/**` file**, before and after. The de-duplicated error sets differ only in TypeScript's ordering of one union in its messages. Both runs printed full diagnostics; no V8 out-of-memory trace |
| V-7 | `npm run build` | **Exit 0**, all 329 pages generated, and all eleven `/api/agents` routes emit as dynamic (ƒ). See DV-9 for the environment it ran in |
| V-8 | `npm run lint:hooks` | Clean, exit 0 |
| V-9 | ESLint on the 16 touched files | **0 errors**, 6 warnings, all on lines this slice did not write (3 `as any` in `executions`, `agent: any` in `intensity` (now commented), an unused `aiReasoning` and `updateData: any` in `[id]/route.ts`) |
| V-10 | `console.*` in touched route files | **0** in all eight route files (`[id]/route.ts` per U-1, `execution-status` per U-2) |

### Mutation table (V-2)

Method: back up the file, record its md5, apply one replacement, run the named suite, restore with
`cp` from the backup, confirm `cmp` identical and the md5 unchanged. Every row below restored
byte-identical.

| # | File | Mutation | Suite | Result |
|---|---|---|---|---|
| M1 | `agents/route.ts` | gate replaced by "user = the `x-user-id` header" | its auth suite | 7 of 8 red, incl. T1, T3 |
| M2 | `[id]/duplicate` | same | its auth suite | 5 of 6 red, incl. T1, T3+T4, T5 |
| M3 | `[id]/executions` | same | its auth suite | 11 of 13 red, incl. T1, T3+T4, T5 |
| M4 | `[id]/intensity` | same | its auth suite | 7 of 8 red, incl. T1, T3+T4, T5, T10 |
| M5 | `[id]/memory/count` | same | its auth suite | 4 of 5 red, incl. T1, T3+T4, T5 |
| M6 | `[id]/status` | same | its auth suite | 9 of 10 red, incl. T1, T3+T4, T5 |
| M7 | `[id]/execution-status` | same | its auth suite | 5 of 5 red |
| M8 | `[id]/intensity` | insert `agent_id` from the request param instead of the checked row | its auth suite | T10 (checked-row case) red |
| M9 | `[id]/intensity` | on a not-owned agent, fall back to an id-only `agents` read | its auth suite | T5 red |
| M10 | `[id]/status` | pre-check disabled | its auth suite | T5 red |
| M11 | `[id]/executions` | `token_usage` read put back on `supabaseServer.from(...)` | its auth suite | T9 red |
| M12 | `[id]/execution-status` | `debug` key put back in the response | its auth suite | T3+T4 red |
| G1 | `[id]/memory/count` | `request.headers.get('x-user-id')` reinstated after the gate | guard | red: ``app/api/agents/[id]/memory/count/route.ts:44 S-1 "x-user-id"`` |
| G2 | `[id]/status` | `const CALLER_HEADER = 'x-user-id'` at module level (C-5 shape) | guard | red (S-1) |
| G3 | `[id]/route.ts` | the helper reinstated | guard | red: `route.ts:18 S-1` and `route.ts:18 S-3 "getUserIdFromRequest"` |
| G4 | `agents/route.ts` | multi-line `searchParams.get(\n 'user_id'\n)` | guard | red (S-1q) |

The guard was also run against the untouched `5adc6b99` archive: it reported exactly the
inventory, **7 header reads (S-1) and 7 helper declarations (S-3)**, one pair per file.

### Owed signed-in checks (U-4)

For the user, with a real session, after the change is deployed to a preview or run locally:

1. Open one of your own agents at `/v2/agents/<id>`. The page loads, execution history shows, the
   AIS/intensity card has numbers, and the memory count shows.
2. Pause the agent, reload, and confirm it stays paused. Re-activate it.
3. Duplicate the agent. You land on the copy, named "(Copy)", in draft.
4. If the legacy `/agents/<id>` page is still in use, its intensity card loads.
5. On `/test-plugins-v2` (admin), "Load agents" lists your own agents (U-3).
6. Signed in as a second test account, open the first account's agent page. You see "not found"
   and none of its data.
7. Signed out, request `/api/agents` in the browser. You get a 401 JSON body with no data.

### Files

Routes (modified): `app/api/agents/route.ts`, `app/api/agents/[id]/duplicate/route.ts`,
`app/api/agents/[id]/executions/route.ts`, `app/api/agents/[id]/intensity/route.ts`,
`app/api/agents/[id]/memory/count/route.ts`, `app/api/agents/[id]/status/route.ts`,
`app/api/agents/[id]/route.ts` (B2 + U-1), `app/api/agents/[id]/execution-status/route.ts` (U-2).

Tests (new): `app/api/agents/__tests__/auth.test.ts`,
`app/api/agents/__tests__/identitySource.guard.test.ts`, and one `__tests__/auth.test.ts` under each
of `[id]/duplicate`, `[id]/executions`, `[id]/intensity`, `[id]/memory/count`, `[id]/status`,
`[id]/execution-status`. Plus `lib/repositories/__tests__/AgentRepository.ownerFilters.test.ts`
(DV-10, FU-10; added after SA's code review).

Docs: this workplan (new) and `docs/workplans/IDENTITY_SWEEP_WORKPLAN.md` (status line, A13, B1/B2
notes, DV-6).

**Proposed commits for the RM** (reordered from §12, DV-8): (1) the B2 hunk of `[id]/route.ts`;
(2) the six B1 routes, their six suites, the guard and
`lib/repositories/__tests__/AgentRepository.ownerFilters.test.ts` (DV-10); (3) the rest of `[id]/route.ts` (U-1);
(4) `execution-status` and its suite (U-2); (5) the two docs.

---

## SA Review Notes

### SA Review — workplan (2026-11-30)

**Reviewed by SA, 2026-11-30, against `5adc6b99`.**
**Status:** ✅ **APPROVED WITH CONDITIONS** (C-1 to C-9 below). Implementation may start once the
user has answered U-1 to U-3; nothing in C-1 to C-9 needs another SA pass on the plan.

Skills walked: `new-api-route` (gate, Zod, error envelope, Pino), `tenant-isolation-guard` (all
six routes are service-role paths that take a caller-supplied agent id), `business-os-schema-check`
(C-7). No import from the entitlements module, no Business OS AI call, no cron. No V6 phase is
touched (rule 8 does not apply). No `## Environment changes` section, and none is needed.

#### What SA re-verified in the tree (not taken on trust)

| Claim | Checked | Result |
|---|---|---|
| 11 route files in the family; `shared-agents/` gone; rows 6, 8, 9 deleted | `git ls-files` | ✅ |
| Six header helpers + one dead helper in `[id]/route.ts` (declared `:16`, zero call sites) | read all seven files | ✅ |
| Row-by-row line refs (helpers, `findById` / `findAllByUser` / `duplicate` / `pause` / `activate` calls, raw `error.message` at `duplicate:45` and `status:61`, intensity id-only select `:66-70`, 403 `:76-78`, insert `:94-102`) | read | ✅ |
| `AgentRepository` default client is the service role (`:55`); `findById` is `.eq('id').eq('user_id').neq('status','deleted').single()`; `updateStatus` and `duplicate` re-scope and use explicit payloads (`:623-636`, `:815-823`) | read | ✅ |
| `getTokenUsageByExecutionIds` (`ExecutionRepository.ts:115`) selects the same columns with the same filter as `executions:135-138` | read | ✅, a like-for-like move |
| Every caller file:line in §3.1, `getAuthHeaders` / `getStoredToken`, `sb-auth-token` listed as legacy (`auth-actions.ts:66`), `test-plugins-v2` layout gated (`:30`) | read | ✅ |
| No server-side, cron or edge caller | `vercel.json`, `.github`, `supabase/functions`, all of `app components lib hooks scripts archive` | ✅. Only the two dev scripts, as stated |
| Session cookie reaches these routes | `createBrowserClient` from `@supabase/ssr`; no `credentials: 'omit'`; the sibling `[id]` GET/PUT already works on the cookie alone | ✅ |
| Middleware does not already gate `/api/*` | `middleware.ts:197` skips `/api` | ✅, so the route is the only gate |
| `console.*` counts: `agents` 2, `intensity` 4, `[id]/route.ts` 51, legacy page 24, legacy card 11 | `grep -c` | ✅. **`execution-status` is 7, not 5** (corrected in FU-1) |
| No CI-run test or guard reads these route files' text | grep | ✅. Two dev scripts (`ais-bulletproof-check.ts`, `validate-ais-core.ts`) read `intensity/route.ts` and want the `AISConfigService` import to stay. It does |

**One fact the Dev missed, relevant to Q-7/U-2:** the only caller of `execution-status`,
`lib/hooks/useAgentExecution.ts`, is **imported by nothing** (the agents list polls `/api/run-agent`
instead, `components/agents/AgentList.tsx:16` inside its own `useAgentExecutionStatus`). Gating
the route therefore changes nothing a user sees. Do **not** delete the hook in this slice:
`lib/validation/__tests__/run-agent-schema.test.ts:38` reads it as a fixture.

#### Rulings on Q-1 to Q-9

| # | Ruling | Reason |
|---|---|---|
| **Q-1** | **`getUser()` from `@/lib/auth`**, inside the handler's `try` (C-1) | It is the `new-api-route` source of truth, and its in-flight dedup matters because the agent page fires four of these routes at once. |
| **Q-2** | **Route-level pre-check, `findById(agentId, user.id)`, fail closed on `!data` → 404** | `tenant-isolation-guard` Step 2. It gives a clean 404 without parsing a repository error whose shape is not a contract, and the cost is one primary-key read. Use the instance the route already holds, so there is one mock seam. |
| **Q-3** | **Yes to both:** `supabaseServer` import replaces the inline client; ownership moves to `agentRepository.findById` (403 → 404, deleted agents → 404) | Same role, one definition, a clean test seam, and a refusal that no longer confirms the agent exists. It also removes one more inline service-role-key reader. |
| **Q-4** | **Yes:** only `token_usage` moves now; the rest is FU-2 | It is the only move with an identical existing method. The `agent_memories` swap would change what the number means (FU-9). |
| **Q-5** | **Option A:** leave the client sends; FU-5 | Once the server ignores the header it is inert. B-full would add 35 `console.*` conversions in two legacy UI files for no security gain, which is the opposite of a small scope. |
| **Q-6** | **Accept both**, with C-6 | 400 on malformed input is rule 2. `booleanParam` is the shared helper; no caller sends the two flags. |
| **Q-7** | **SA recommends ADDING `execution-status` to this slice as its own commit, but it is the user's call (U-2).** If he says no, FU-1 stays at **High** and is filed by name (C-9) | Severity **High is confirmed**: no session check on a service-role read of run records. It falls short of Critical only because the caller must already hold an agent id. The fix has the same shape as the other five routes, about 30 lines plus one suite, and no visible caller (see above). Adding it is a scope change, so it goes to the user as a plain yes/no, below. |
| **Q-8** | **Accept the interim per-family guard**, with C-5 | It is not a new pattern: `runAgentBoundary.guard.test.ts` is the precedent, and it reuses `tests/helpers/source-scan.ts` (sweep G2 holds). It scans one folder, so it adds no measurable CI time. When Slice A's repo-wide guard lands, Slice A's task list must say whether this file is deleted or kept. Record that line in the sweep workplan's Slice A tasks at T-13. |
| **Q-9** | **In scope** | Same handlers, already being rewritten, and the same treatment Slice 0 got. Leaving a raw repository message in a body this slice rewrites would fail the code review. |

#### Per-route correctness — confirmed, subject to the conditions

- **401 first:** the plan puts the gate before `await params`, `request.json()`, any Zod parse and
  any client or repository call. T1/T2 prove it. ✅
- **Session id only:** no header, query or body fallback, and nothing unverified is logged. ✅
- **user_id filtering (rules 1 and 4):** `agents` via `findAllByUser` (`.eq('user_id')`; its
  `agent_executions` count read is by the owned agents' ids). `executions`, `memory/count` and
  `intensity` read children by `agent_id` only *after* an owned-parent pre-check. That is the
  `tenant-isolation-guard` parent-owned shape and is correct for tables reached through the agent.
  The remaining direct reads are FU-2, recorded and not silently kept. ✅
- **Service-role writes (`tenant-isolation-guard` Step 4):**
  - **`status`:** an update scoped by `.eq('id').eq('user_id')` with a fixed payload, no upsert and no caller fields. ✅
  - **`duplicate`:** the insert payload is built field by field from the *owned* original, and `user_id` is the session id. The `agents` BEFORE INSERT trigger in the repo keys only on `NEW.user_id`, which is now the caller's own id. ✅ Live trigger list: C-7.
  - **`intensity`:** the insert is reached only after the pre-check, and `agent_id` comes from the checked row. Today the payload spreads `DEFAULT_INTENSITY_METRICS` *after* `agent_id` / `user_id`. That constant is typed `Partial<AgentIntensityMetrics>`, so it is allowed to carry `user_id`. It does not today, but a later edit could make the spread overwrite the authenticated id. → **C-2**.
- **Zod (rule 2):** uuid on every `[id]` param, query schemas on `agents` and `executions`, and a body schema on `status`. `duplicate`, `intensity` and `memory/count` take no other input. ✅ (C-6)
- **Error envelope:** `{ success:false, error, details? }`, with `details` only in development. The four raw-text leaks are closed. ✅
- **Success shapes unchanged** for callers, including intensity's un-enveloped breakdown. ✅

#### Test plan — accepted, with C-3 to C-5

The identity-lock matrix (T1 to T9) covers what was asked: a spoofed header is ignored (T3), the
data layer is never reached on refusal (T1, T2, T5, T6), refusal comes before parsing (T2), and
writes are never attempted on not-owned (T5). The source guard strips comments with the shared
stripper, normalises CRLF, matches multi-line and every quote style, has floors, and has
in-suite fixtures plus hand mutations recorded per G8. `tests/jest-no-network.ts` covers the
suites. Gaps closed by the conditions: the mock seam (C-3), the intensity insert payload (C-4),
and the constant-indirection escape in S-1 (C-5).

#### Public-repo wording — edited by SA

The `execution-status` finding is now described as a missing session check, not as an impact
recipe. I changed: §Overview (two sentences), §2.2 (the "any caller who has an agent id can
read…" sentence), FU-1, and U-2. I also corrected §4.1's "returns `null` on any error" (a thrown
verification propagates) and the Status line. The doc has no local paths, project refs, real
user ids or ticket ids. **C-8** carries the same framing into later text.

*Not this file, observation only:* line 29 of `IDENTITY_SWEEP_WORKPLAN.md` (pre-existing, on
`main`) carries a local worktree path. Whoever next edits that doc should drop it.

### Conditions

| # | Condition | Checked at |
|---|---|---|
| **C-1** | `const user = await getUser()` is the first awaited call in every handler and sits **inside** the handler's `try`. Before it: only the correlation id and the logger child. `userId: user.id` is added to the logger child only after the gate. No `request.headers.get(...)`, `searchParams` or body value is ever an identity source or a log field for identity. | Code review |
| **C-2** | Ownership pre-check on every `[id]` route branches on `!data` and treats an error as not-owned. It runs before any child read, any write and `buildIntensityBreakdown`. The intensity insert payload puts identity **after** the spread: `{ ...DEFAULT_INTENSITY_METRICS, agent_id: agent.id, user_id: user.id }`, with `agent_id` taken from the checked row, not from `params`. | Code review |
| **C-3** | Each suite mocks the **exact module specifier its route imports**: `status` imports `@/lib/repositories/AgentRepository`, the others `@/lib/repositories`. Each suite also always mocks `@/lib/supabaseServer`, so no real client is ever built. T4 asserts the mocked repository methods **were** called with A. T5 asserts `findById` was called with `(agentId, A)`. Together these prove a 404 or 401 came from the ownership or session check, not from an unmocked call failing under the no-network guard. | Code review + QA |
| **C-4** | Add **T10** for intensity: with no metrics row, the insert receives exactly the defaults plus `agent_id` = the checked id and `user_id` = A, and nothing from the request. The intensity T5 also asserts no `from('agent_intensity_metrics')`, no `from('token_usage')`, and no `AISConfigService` or `SystemConfigService` call. | Code review |
| **C-5** | Widen S-1 to flag a **string literal** (any quote, any position, not only as a `.get(` argument) whose content is header-shaped, i.e. `/^x-.*user[-_ ]?id$/i`. That closes `const H = 'x-user-id'; headers.get(H)`. Add that two-line form as a must-flag fixture, and **remove** `headers.has('x-user-id')` from the must-not-flag list, because no agents route has a reason to name the header. Keep the `.get(<user id literal>)` rule for query reads. | Code review |
| **C-6** | Query schemas use Zod's default strip mode, **not** `.strict()`, so the test page's stray `?user_id=` is ignored rather than rejected, matching U-3. The `agents` T3 sends `?user_id=B` plus `x-user-id: B` and asserts `findAllByUser` got A. | Code review |
| **C-7** | Before T-5/T-7, run a read-only live schema check (`business-os-schema-check` skill) listing the triggers on `agents` (INSERT and UPDATE) and `agent_intensity_metrics` (INSERT). Record the trigger **names and the column each keys on** in Implementation Notes, with no project identifiers. If any trigger writes to another row keyed on something other than the checked agent id or the session user id, stop and return to SA. | Before implementation |
| **C-8** | Implementation Notes, commit messages and the PR body describe `execution-status` (and the header class) the way this doc now does: a missing session check, with no request examples, no "how to" sequence and no ids. | RM / code review |
| **C-9** | **If U-2 = yes:** `execution-status` gets the same shape: C-1 gate, uuid param, `findById(agentId, user.id)` pre-check → 404 before **any** `agent_executions` read, the `debug` key removed from the response (the hook does not read it), the 7 `console.*` converted to Pino, and the error envelope with `details` only in development. Add one suite (T1, T3, T4, T5, T6) and include the file in the guard floors. **If U-2 = no:** FU-1 is filed by name on the sweep's Q8 "unauthenticated service-role read surfaces" follow-up at **High**, and the sweep status line says so. | Code review |

The Q-8 bookkeeping (record in Slice A's tasks that this guard is deleted or kept) and the
existing V-2 / G8 rule both stand. On V-2, **QA independently re-runs at least two** of the
per-route mutations.

### Optimisation suggestions (non-blocking)

- Intensity: on error bodies, prefer omitting `details` entirely. The route's *success* payload
  also has a `details` object, and the agent page reads `intensityResult?.details?.token_stats`
  without checking `ok`. A development string there is harmless today, but it is a name collision.
- Extend T3's "no B anywhere" assertion to the mocked logger's calls, which pins "none is logged".
- FU-4 (audit on `status` / `duplicate`) and FU-7 (409 for an invalid transition) are good next
  slices. They are correctly kept out of this one.

### Decisions that are the user's (plain language)

1. **U-2, the "is this agent running?" endpoint.** It does not check who is asking. SA
   recommends **fixing it in this slice, as its own commit**. It is about 30 lines and one test,
   and nothing on screen changes because no page uses it today. If you would rather keep this
   slice to exactly the six routes, it goes on the follow-up list as High priority.
2. **U-1, the logging cleanup in the agent detail route** (51 old log lines, in the file this slice
   touches only to delete unused code). SA recommends **yes, as a separate commit**.
3. **U-3, the admin test page.** "Load agents" will show only your own agents. SA recommends
   **accept**.
4. **U-4.** About five minutes of signed-in checks after the change (§8).

### Approval

- [x] Workplan approved. Proceed to implementation once U-1 to U-3 are answered, subject to C-1 to C-9.

### SA Code Review (2026-11-30)

**Code Review by SA, 2026-11-30, against `5adc6b99`.**
**Status:** ✅ **APPROVED WITH CONDITIONS.** No code change is required before QA. The conditions
(RC-1 to RC-4 below) apply at commit time, to the RM.

Scope reviewed: the eight route files under `app/api/agents/**`, the eight new test files, this
workplan and the sweep workplan. The other slice in the same worktree (`lib/pilot/**` and its
workplan) was not reviewed. Every claim below was checked against the code or by running it, not
taken from the Implementation Notes.

#### C-1 to C-9: read in the code

| # | Verdict | What SA checked |
|---|---|---|
| C-1 | ✅ | In all seven gated handlers (six B1 routes plus `execution-status`), the only code before `await getUser()` is the correlation id and `logger.child({ correlationId })`, and the call sits inside the `try`. `userId` joins the logger only after the gate. The only header read in any of the seven is `x-correlation-id`. `status` gates before `await params` and before `request.json()`. |
| C-2 | ✅ | Every `[id]` route branches on `error \|\| !data` and returns a 404 before any child read, write, config call or `buildIntensityBreakdown`. Writes and child reads use the checked row's `id`, not the request param. The intensity insert is `{ ...DEFAULT_INTENSITY_METRICS, agent_id: agent.id, user_id: user.id }`, so identity comes after the spread. |
| C-3 | ✅ | Each suite mocks the specifier its route imports. `status` mocks `@/lib/repositories/AgentRepository` and the other routes mock `@/lib/repositories`. Every suite mocks `@/lib/supabaseServer`. T4 and T5 assert the calls were made with A. |
| C-4 | ✅ | Both T10 cases are present. Intensity T5 asserts zero `.from()` calls and zero config-service calls. |
| C-5 | ✅ | S-1 matches the whole literal, at any position. Both fixtures named in C-5 are must-flag fixtures. `headers.has` is gone from the must-not-flag list. |
| C-6 | ✅ | No query schema uses `.strict()`. The `agents` T3 sends `?user_id=B` and `x-user-id: B`. |
| C-7 | ✅ | The trigger table is recorded, with no project identifiers. |
| C-8 | ✅ | The route comment, the test header and these notes describe a missing session check. They give no request recipe and no ids. |
| C-9 | ✅ | The `debug` key and its extra read are gone. The pre-check runs before `getRunningExecutions` and `getLatestExecution`. The file has 0 `console.*`. The 500 body is guarded for development. The file is in `REQUIRED_FILES`. |

**Error envelope:** all seven handlers return `details` only when `NODE_ENV === 'development'`.
Intensity returns no `details` at all, per the earlier optimisation note. ✅

**Success shapes:** each one is unchanged against its readers:
- `agentApi.updateStatus` and `agentApi.duplicate` read `data.agent`.
- `agentApi.getExecutions` reads `data.executions`, and `getMemoryCount` reads `data.count` (all in `lib/client/agent-api.ts`).
- The `/test-plugins-v2` page reads `result.agents`.
- The agent page reads intensity's `intensityResult?.details?.token_stats`.
- `AgentIntensityCardV2` and the legacy pages read the un-enveloped breakdown after checking `ok`.
- The `execution-status` keys match the hook's `ExecutionStatus` interface, minus `debug`, which the hook never read. ✅

**Logging:** there are 0 `console.*` calls in all eight route files. ✅

**ESLint on the 16 files:** 0 errors and 6 warnings, all on lines this slice did not write. This matches V-9. ✅

#### `tenant-isolation-guard`: every service-role write

| Write | Keyed on | Verdict |
|---|---|---|
| `duplicate` → `agents` INSERT | Called as `duplicate(owned.id, user.id)`. The repository re-reads with `findById(id, userId)` and inserts an explicit allow-list copied from that owned row, with `user_id: userId` from the session. The BEFORE INSERT trigger keys on `NEW.user_id`, which is the session user (C-7). | ✅ Only server-derived ids |
| `status` → `agents` UPDATE | Called as `pause`/`activate(owned.id, user.id)`. `updateStatus` re-reads with `findById(id, userId)`, then runs `update({ status, updated_at, deactivation_reason })` with `.eq('id').eq('user_id')`. The payload is fixed, and there is no upsert. | ✅ Only server-derived ids |
| `intensity` → `agent_intensity_metrics` INSERT | `agent_id` comes from the checked row and `user_id` from the session, both after the spread. The AFTER trigger keys on `NEW.agent_id`, which is the checked agent (C-7). | ✅ Only server-derived ids |

#### Deviations: rulings

| # | Ruling |
|---|---|
| DV-3 | **Accept.** CLAUDE.md's error format and §4.4 of this plan both say `details` only in development. The 400 still names the problem in `error`. |
| DV-4 | **Accept.** Before this change, `runningExecutions && …` could evaluate to `null`. Its only reader is `useAgentExecution`, which declares `isRunning: boolean`, uses the value only for truthiness (the poll interval and the debug line), and is imported by nothing. No caller depends on `null`. A related side effect, also with no visible caller: `findById` excludes soft-deleted agents, so `execution-status` for a deleted agent is now a 404. |
| DV-5 | **Accept for this slice.** The suites' mocks differ (intensity's records chains through a Proxy), so one shared helper would not have been a straight extraction. Correction to the stated reason: `tests/helpers/` already exists as a non-suite location (`source-scan.ts`), so a shared mock there would **not** be a new pattern. If Slice B reuses the chainable mock, extract it there. |
| DV-7 | **Accept** as a residual for Slice A's A1. SA mutations X2 and X3 below show two more shapes the per-family guard does not see: a query-string id taken through `Object.fromEntries(...)` destructuring, and a header name built at run time. In both cases the route's identity-lock suite went red. The suites backstop the guard, so the interim guard does not need widening here. Slice A should take all three shapes as A1 fixtures. |
| DV-8 | **Accept the reorder.** See "Commit order" below. |
| DV-9 | **Accept.** See "Build evidence" below. |

#### Tests can fail: SA's own mutations (different from M1 to M12 and G1 to G4)

Method: back up the file, apply one replacement with a script that requires exactly one match, run
the named suite, restore with `cp`, confirm `cmp` identical and the md5 unchanged, then re-run green.
`npx jest app/api/agents --ci` before and after: **8 suites, 84 tests, green.**

| # | File | Mutation | Result | Restored |
|---|---|---|---|---|
| X1 | `[id]/status` | The 401 gate moved after `request.json()` (the body is parsed first, and a non-JSON body returns 400) | **Red:** T2 ("401s with no session before a non-JSON body or a bad id is parsed") | ✅ md5 equal, 10/10 green |
| X2 | `agents` GET | `const { user_id: queryUserId } = Object.fromEntries(new URL(request.url).searchParams)`, then `findAllByUser(queryUserId ?? user.id, …)` | **Red:** T3. The guard stayed **green** (a blind spot, see DV-7) | ✅ md5 equal, 37/37 green |
| X3 | `[id]/executions` | `findById(id, request.headers.get(['x','user','id'].join('-')) ?? user.id)` (the header name built at run time) | **Red:** T3 + T4. The guard stayed **green** (a blind spot, see DV-7) | ✅ md5 equal, 13/13 green |
| X4 | `[id]/intensity` | An `agent_intensity_metrics` read by the request id **before** the ownership pre-check | **Red:** T5, plus both T10 cases | ✅ md5 equal, 8/8 green |
| X5 | `[id]/execution-status` | `getRunningExecutions(<request id>)` **before** the pre-check | **Red:** T5 ("no run record is read") | ✅ md5 equal, 5/5 green |
| X6 | `[id]/duplicate` | The repository-error 500 returns `details: error.message` without the development guard | **Red:** T8 | ✅ md5 equal, 6/6 green |
| X7 | `lib/repositories/AgentRepository.ts` (not in this slice) | `findById` loses `.eq('user_id', userId)`, so the pre-check returns the row whatever its owner | **Survived:** `app/api/agents` plus every `AgentRepository.*` unit test, 109/109 green | ✅ md5 equal |

X7 is expected by design (C-3 mocks at the repository seam). It shows that the ownership boundary
of all six `[id]` routes rests on one repository filter that **no test pins**. This gap predates
the slice and the file is outside its diff, so it is not a condition here. It is filed as FU-10.

#### Commit order (DV-8)

The check was run in a scratch extract made with `git -c core.autocrlf=false archive 5adc6b99`, not in the worktree.

1. `b2-dead-helper.patch` applies cleanly to the base `[id]/route.ts`. The result differs from base
   by **16 deletions and nothing else**, which is the helper block. It is byte-identical to the Dev's B2-only file.
2. `u1-id-route-pino.patch` then applies cleanly. The result is **byte-identical** (`cmp`, same md5)
   to the working copy's `[id]/route.ts`.
3. **Every commit green.** The extract has no `node_modules`, and linking one in carries the known
   shared-junction hazard. So the commit states were run as a temporary two-file overlay in the
   worktree, restored and checked with `cmp` and md5 like the mutations:

   | After commit | `[id]/route.ts` | `execution-status/route.ts` | `npx jest app/api/agents` | Result |
   |---|---|---|---|---|
   | (1) B2 | B2-only | base | — | No test reads these files, and no new test exists yet. Trivially green |
   | (2) B1 + suites + guard | B2-only | base | its suite excluded | **7 suites, 79 tests, green.** The guard's floors pass because the base `execution-status` exists and has no flagged shape |
   | (3) U-1 | final | base | its suite excluded | **7 suites, 79 tests, green** |
   | (4) U-2 | final | final | all | **8 suites, 84 tests, green** |

   Each file at each commit is either its base version or its final version. Base and final both pass
   the existing per-file repo guards (V-4), so the intermediate states add no risk there.
   The reorder is needed: the guard scans `[id]/route.ts`, and the base helper trips S-1 and S-3
   (the Dev's G3). B1 before B2 would leave commit (1) red.

#### Build evidence (DV-9)

**Sufficient for code review.** SA did not run a build.
- **What failed without env vars:** "collect page data", in two routes outside this slice. Neither imports a file from this slice. Each builds a client at module load.
- **What the placeholder run shows:** with placeholder values, that same phase loads **every** route module, all eleven `/api/agents` routes included. A load-time fault in a route from this slice would therefore have surfaced. All eleven emitted as dynamic (ƒ).
- **What it does not show:** runtime behaviour against real services. U-4 covers that.
- **Who has the final word:** the main session's build (RC-4) and the PR's required Build check.
- **Secrets:** the placeholders were built from key names only, and the file holding them is untracked and outside the repo. ✅

#### Public-repo wording

Scanned all 18 files in scope for drive paths, user folders, personal names, temp or scratch paths, email domains, project hostnames, key prefixes and URLs:
- **Route files and test files:** none found. The test ids are synthetic (`aaaaaaaa-…`, `bbbbbbbb-…`, `cccccccc-…`).
- **This workplan:** it mentions "the scratchpad" twice (§8, T-1) but never gives its path.
- **`IDENTITY_SWEEP_WORKPLAN.md`:** the local worktree path on the old line 29 **is removed** (DV-6), and the diff adds no path.

Observation only: line 885 of that doc, which this slice does not touch, still names a worktree *folder* (not a path). Whoever next edits the doc may drop it. ✅

#### Findings

| # | Finding | Severity |
|---|---|---|
| F-1 | No unit test pins `AgentRepository.findById`'s `.eq('user_id')`, and every `[id]` route's ownership boundary depends on it (X7 survived). **FU-10:** add one repository test asserting the filter chain of `findById`, `findAllByUser`, `updateStatus` and `duplicate` | Medium (follow-up, not a condition) |
| F-2 | Seen while checking callers; not caused by this slice. `AgentIntensityCardV2`'s execution poll reads `{ data: executions }`, but the route returns `executions`, so the poll never sees a new run. **FU-11** | Low |
| F-3 | The guard misses the X2 and X3 shapes. The suites catch both. Add them to Slice A's A1 fixtures alongside DV-7 | Info |
| F-4 | `execution-status` for a soft-deleted agent is now a 404 (DV-4 ruling). No visible caller | Info |
| F-5 | The new sweep status line says "awaiting SA code review and QA". Update it at merge | Low |

#### Optimisation suggestions (non-blocking)

- `executions` keeps three pre-existing `as any` casts on `execution.logs` with no comment (rule 6).
  The handler was rewritten in this slice, so a one-line reason, or a narrow `logs` type, would
  finish the job. Intensity's `agent: any` already got its comment.
- DV-5: if Slice B needs the chainable Supabase mock again, move it to `tests/helpers/`.

#### Conditions for the RM (RC)

| # | Condition |
|---|---|
| RC-1 | Commit in the DV-8 order: (1) the B2 hunk alone, (2) the six B1 routes, their six suites and the guard, (3) the rest of `[id]/route.ts`, (4) `execution-status` and its suite, (5) the two docs. Stage `[id]/route.ts` by applying the two patches to the **index** (`git apply --cached`), not to files outside the repo. With the global `core.autocrlf=true`, a `git apply` outside a repo writes CRLF. After commit (3), `git diff` on that file must be empty. |
| RC-2 | Only the files listed under Implementation Notes → Files. Nothing from `lib/pilot/**`, and not `docs/workplans/workflowpilot-structured-logging-workplan.md`. |
| RC-3 | C-8 applies to every commit message and the PR body. |
| RC-4 | The main session's final `npm run build` and the per-file typecheck are green before the push. QA's report records its independent re-run of at least two per-route mutations (V-2 rule). The U-4 signed-in checks stay owed after deploy. |

### Code Approved for QA: **Yes**

---

## QA Testing Report

**QA, 2026-11-30, against `5adc6b99` plus the uncommitted slice files.**
**Test mode:** full · **Focus:** security, api · **Skipped:** browser checks (U-4, owed to the user after deploy) and `npm run build` (the main session ran it; QA was told not to)
**Strategy used:** A + B (Jest with every seam mocked). A throwaway QA harness kept **outside the repo** drove all seven gated handlers on head and on a `git archive 5adc6b99` extract, so the base and head success bodies could be diffed. No test reached the network.
**Input source:** the main session's QA brief, plus RC-4.

**Verdict: ✅ PASS.** There are no High or Medium bugs. Four Low/Info test gaps are listed below. None of them is a defect in the shipped behaviour, and none blocks the commit.

### Tests: exact counts

| Run | Head (worktree) | Base (`5adc6b99` archive) |
|---|---|---|
| `npx jest app/api/agents lib/repositories/__tests__/AgentRepository.ownerFilters.test.ts --ci` | **9 suites, 89 tests, all green**: 7 route suites, 1 guard, 1 repository suite | n/a (the suites are new) |
| Related suites: `anon-default-repositories.guard` (43), `envConfigHardening.guard` (162), `app/api/run-agent/**` incl. `run-agent-sandbox` (16 + 27 + 7), `run-agent-schema` (46), `test:authz-guard` pair (119 + 84) | **8 suites, 504 tests, all green** | 8 suites, 504 tests. One failure: the `security-definer-surface` O-1 tripwire runs `git ls-files`, and an archive has no `.git`. This is an extract artefact. Every other test has the same result on both sides |
| `test:authz-guard` (the 2 suites above) | **203/203 green** | 202/203 (the same artefact) |
| QA harness (throwaway, 55 cases over the 7 handlers) | **55/55 green** | 40 of 55 red when run with the head expectations, so the harness can tell the two apart. In collect-only mode, 8/8 success bodies were recorded |
| `tsc --noEmit` (`.next/types` deleted after the main session's build had finished; 8 GB heap) | **1,834** errors; **0** in any `app/api/agents/**` file or in the new repository test; no out-of-memory trace; exit 2 with full diagnostics | **1,834**; 0 in `app/api/agents/**`. The per-file error counts are identical |
| `npm run lint:hooks` | **Clean, exit 0** | — |

### Behaviour findings (the QA harness, all 7 gated handlers)

| Check | `agents` | `duplicate` | `executions` | `intensity` | `memory/count` | `status` | `execution-status` |
|---|---|---|---|---|---|---|---|
| No session, with `x-user-id`/`x-userid`, `?user_id=`, `?userId=` and body `userId`/`user_id` all naming B → 401 `{ success:false, error:'Unauthorized' }`; no repository, `from()`, helper or config call | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| No session and a bad id → still 401 (the gate comes before parsing) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Session A plus every spoof naming B → 200. Every repository call carries A, and B appears in **no** mock call, query op or log call | ✅ (only A's agent listed) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| A's session on B's agent → 404 `{ success:false, error:'Agent not found' }`. The only data call is `findById(B's agent, A)`. No write, no child read, no insert. B's agent name is not in the body | n/a | ✅ | ✅ | ✅ (no metrics insert) | ✅ | ✅ | ✅ |
| Missing agent → the same 404 as not-owned | n/a | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `getUser` throws → 500. `details` is absent in production and test; it is present only in development (intensity never sends it, by design) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Repository error → 500 with the raw text only in development | ✅ | ✅ | — | — | — | ✅ | — |
| **Success body: head against base, same mocked data** | identical | identical | identical (incl. metrics and token enrichment) | identical, both with metrics present and on the first-view insert path | identical | identical (pause and activate) | identical except the removed `debug` key (C-9, intended) |

Extra checks, all ✅:
- `status`: a non-JSON body is a 400 and nothing is read.
- `status` and `agents`: 400 bodies carry `details` only in development.
- `executions`: `limit` = `0`, `abc` and `1001` are 400s and nothing is read.
- `intensity` first-view insert: `agent_id` is the checked row's id and `user_id` is A, even with `x-user-id: B`. The payload differs from base only in key order (identity now comes after the spread, C-2).

### Callers (read; none is changed by this slice; `git diff 5adc6b99` is empty for all of them)

| Caller | Reads | Head provides | Result |
|---|---|---|---|
| `lib/client/agent-api.ts`: `updateStatus`, `duplicate`, `getExecutions`, `getMemoryCount` | `data.agent`, `data.executions`, `data.count`, branches on `ok`/`success` | same keys (diffed above) | ✅ |
| `app/v2/agents/[id]/page.tsx` intensity pre-fetch | `intensityResult?.details?.token_stats` | the un-enveloped breakdown, unchanged | ✅ |
| `AgentIntensityCardV2` intensity fetch / legacy `AgentIntensityCard` / legacy `(protected)/agents/[id]` page | `ok`, then the breakdown, `routing_config`, `details.*` | unchanged | ✅ |
| `/test-plugins-v2` "Load agents" | `result.agents` | `{ success, agents }`; the session user's agents (U-3) | ✅ |
| `useAgentExecution` | `success`, `isRunning`, `latestExecution`, `runningExecutions`, `nextRun`, `nextRunFormatted`, `agentMode`, `agentStatus` | all present; `debug` gone (never read) | ✅ |
| **FU-11**, the `AgentIntensityCardV2` execution poll | `{ data: executions }` | `executions`, with no `data` key on **both** base and head (the diff above) | **Unchanged, not made worse.** It was already broken and is still broken in the same way |

### Mutations (QA's own Q1 to Q9, different from M1 to M12, G1 to G4 and X1 to X7, plus the RC-4 re-runs of M5 and M10)

Method: back up the file, apply one replacement with a script that requires exactly one match (and keeps the file's line endings), run the named suite, restore with `cp`, confirm `cmp` identical and the md5 unchanged, then re-run green. Every row was restored byte-identical and was green again afterwards.

| # | File | Mutation | Suite | Result |
|---|---|---|---|---|
| Q1 | `[id]/duplicate` | Pre-check becomes `if (ownedError)` (the `!owned` half dropped) | its suite | **Survived** (6/6). See E-3 |
| Q2 | `[id]/execution-status` | Id parsed **before** the session gate (no session + bad id → 400, not 401) | its suite | **Survived** (5/5); the suite has no T2. The QA harness went red ("still 401 first"). See E-1 |
| Q3 | `[id]/executions` | The Zod 400 returns `details` without the development guard | its suite | **Survived** (13/13); T7 asserts only the status. See E-2 |
| Q4 | `[id]/intensity` | Routing-config read started **before** the session gate | its suite | **Red**: T1, T5 |
| Q5 | `[id]/intensity` | Not-owned back to the old **403** | its suite | **Red**: T5 |
| Q6 | `[id]/status` | `pause`/`activate` swapped | its suite | **Red**: T3+T4, T4 (activate), T8 |
| Q7 | `[id]/memory/count` | Logger child gains `claimedUser: request.headers.get('x-user-id')` | its suite + guard | **Red**: T3+T4 (B in the log calls) and the guard (`memory/count/route.ts:45 S-1 "x-user-id"`) |
| Q8 | `lib/repositories/AgentRepository.ts` | `findAllByUser` loses `.eq('user_id', userId)` | `AgentRepository.ownerFilters` | **Red**: "findAllByUser filters on the owner" (DV-10 only mutated `findById`) |
| Q9 | `agents` GET | `findAllByUser(searchParams.get('owner') ?? user.id, …)` | its suite + guard | **Survived** (37/37). See E-4 |
| M5 (re-run) | `[id]/memory/count` | Gate replaced by "user = the `x-user-id` header" | its suite | **Red**: 4 of 5 (T1, T3+T4, T5, T6). This matches the Dev's record |
| M10 (re-run) | `[id]/status` | Pre-check disabled (`owned = { id: agentId }`) | its suite | **Red**: T5, T3+T4. The Dev recorded T5; QA's form also skips the `findById` call that T3+T4 asserts |

### Commit order (RC-1), checked independently

Both patches were run in a scratch copy of the base `[id]/route.ts` taken from a `git -c core.autocrlf=false archive 5adc6b99` extract:
- `b2-dead-helper.patch` passed `git apply --check` and applied. The result is **16 deletions and nothing else**: the `getUserIdFromRequest` block, which has no call site in the base.
- `u1-id-route-pino.patch` passed `--check`, applied, and gave a file **byte-identical** to the working copy (`cmp`, md5 equal).
- `git apply --cached --check` of the B2 patch against the worktree's index also passes, and nothing is staged.
- A read of the U-1 diff found no change outside logging, apart from an `if (scheduleUpdateResult) {}` block that held only a `console.log` and is now empty.

### Issues found

#### Bugs (must fix before commit)

None.

#### Performance issues

None new. FU-6 (`limit` applied in memory) is unchanged.

#### Edge cases / test gaps (nice to fix; none blocks)

1. **E-1: `execution-status` has no T2.** No suite pins "no session and a bad id → 401", so Q2 (the id parsed before the gate) survives. The code is correct today. Add the T2 case that the other six suites have. — `app/api/agents/[id]/execution-status/__tests__/auth.test.ts` — **Low**. ✅ **Closed** 2026-11-30 by Dev (DV-11): T2 added; Q2 now red.
2. **E-2: `executions` T7 does not assert the 400 body**, so Q3 (unguarded `details`) survives. The flattened Zod issues hold field messages only, with no internal data. Assert `details` is undefined outside development, as `status` T7 does. — `app/api/agents/[id]/executions/__tests__/auth.test.ts` — **Low**. ✅ **Closed** 2026-11-30 by Dev (DV-11): T7 asserts the exact body outside development; Q3 now red.
3. **E-3: the `!owned` half of the pre-check is not pinned.** Every T5 mocks `{ data:null, error }`, so dropping `!owned` (Q1) survives. It is not exploitable: `findById` uses `.single()`, so "no row" always carries an error, and a null `owned` would throw into the generic 500, which fails closed. One T5 variant with `{ data:null, error:null }` would pin it. — all `[id]` suites — **Info**
4. **E-4: an identity read under a parameter name no rule knows** (`?owner=`, Q9) passes both the guard and the suites. This is the same class as DV-7 and F-3: add it to Slice A's A1 fixtures. — **Info**
5. `/test-plugins-v2` "Load agents" still refuses to run with an empty User ID box, even though the value is now ignored. This follows from U-3 (accepted) and is cosmetic. — **Info**

### Owed signed-in checks (U-4), for the user

These are listed under [Implementation Notes](#owed-signed-in-checks-u-4). QA did not run them because there is no browser session. The plain-language version is in QA's hand-back to the main session.

### Final status

- [x] All acceptance criteria pass. Ready for commit, in the RC-1 order. The U-4 signed-in checks stay owed after deploy.
- [ ] Issues found. Dev must address before commit.

---

## Commit Info

_(RM)_

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-11-30 | Created | Workplan for sweep items B1/B2, re-verified on `origin/main` `5adc6b99`. Rows 6, 8 and 9 were deleted by RLS slice 2c-1 (`aefbdd6f`), so six routes remain to gate and seven helper copies to delete. All callers are same-origin browser fetches; there is no production server-side or bearer-only caller. New finding: `agents/[id]/execution-status` has no identity check (put to SA Q-7 and user U-2). 9 SA questions, 4 user decisions. No code written. |
| 2026-11-30 | SA workplan review | **APPROVED WITH CONDITIONS** (C-1 to C-9). Q-1 to Q-9 ruled. SA confirmed `execution-status` at High and recommends adding it as its own commit, which is the user's decision (U-2). Its only caller, a hook, is imported nowhere. SA corrected the `execution-status` `console.*` count (7, not 5). Public-repo wording neutralised in §Overview, §2.2, FU-1 and U-2; §4.1's `getUser` failure description corrected. |
| 2026-11-30 | User decisions + implementation | U-1 to U-4 recorded (§15); C-7 trigger check recorded. **Code complete:** six B1 routes on the session, seven helpers deleted, `execution-status` gated (U-2), `[id]/route.ts` converted to Pino (U-1). Added 7 route suites and 1 source guard: 84 tests, green. 16 mutations, all red, all restored byte-identical. `tsc` 1,834 → 1,834 with 0 in touched files; build exit 0; `lint:hooks` and `test:authz-guard` green; full gate has no new failure attributable to this slice. DV-1 to DV-9. Status line and A13 added to the sweep workplan. |
| 2026-11-30 | SA code review | **APPROVED WITH CONDITIONS**, Code Approved for QA. C-1 to C-9 confirmed in the code. All three service-role writes are keyed only on server-derived ids. DV-3, DV-4, DV-5, DV-7, DV-8 and DV-9 accepted. SA ran 7 mutations of its own: 6 went red and were restored byte-identical. X7 (repository `findById` without its `user_id` filter) survived, so FU-10 was added. The DV-8 patch chain was verified in a scratch `git archive` extract: byte-identical, and every commit state green. Build evidence ruled sufficient for review. Public wording clean. FU-10 and FU-11 added. RC-1 to RC-4 are for the RM. |
| 2026-11-30 | SA F-1 / FU-10 closed (Dev) | Added `lib/repositories/__tests__/AgentRepository.ownerFilters.test.ts`, 5 tests, pinning the owner and id filters of `findById`, `findAllByUser`, `updateStatus` (via `pause`) and `duplicate`. SA's X7 (`findById` without `.eq('user_id')`) now turns 3 of 5 red, and removing `.eq('id')` also turns 3 of 5 red. Both were restored with `cp` (`cmp` identical, md5 unchanged), and the suite was green again. `AgentRepository.ts` is unchanged. `lib/repositories/__tests__` + `app/api/agents`: 159 suites, 3,466 tests, green. Goes in RM commit (2). DV-10. |
| 2026-11-30 | QA | **PASS.** Slice suites 9/89 green; related suites 8/504 green, the same as the `5adc6b99` archive apart from one git-less extract artefact; `test:authz-guard` 203/203. A QA harness outside the repo drove the 7 gated handlers: 55/55 on head, while 40/55 went red against base. 401, spoof, 404 and `details` behaviour confirmed. Success bodies are identical to base except the intended removal of `debug` from `execution-status`. FU-11 is unchanged. Of QA's 9 mutations, 5 went red (Q4–Q8) and 4 survived (Q1, Q2, Q3, Q9). RC-4's re-runs of M5 and M10 both went red. All were restored byte-identical. The RC-1 patch chain reproduces `[id]/route.ts` byte for byte. `tsc` 1,834 → 1,834, with 0 in touched files and no OOM. `lint:hooks` clean. No bugs. E-1 to E-4 are Low/Info test gaps. |
| 2026-11-30 | QA gaps E-1, E-2 closed (Dev) | Test-only. `execution-status` T2 added; `executions` T7 asserts the exact 400 body outside development. QA's Q2 now turns 1 of 6 red and Q3 turns 5 of 13 red. Both were restored with `cp` (`cmp` identical, md5 unchanged) and went green again. `npx jest app/api/agents lib/repositories/__tests__/AgentRepository.ownerFilters.test.ts --ci`: **9 suites, 90 tests, green.** No route code changed. DV-11. |
