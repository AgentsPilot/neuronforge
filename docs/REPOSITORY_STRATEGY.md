# Repository Strategy Guidelines

## Overview

This document outlines the repository pattern implementation used in the NeuronForge application. The repository layer serves as an abstraction between the database and business logic, providing a clean separation of concerns and centralizing all data access operations.

## Architecture Principles

### What is the Repository Pattern?

The repository pattern is a design pattern that mediates between the domain/business logic layer and the data mapping layer. It provides a collection-like interface for accessing domain objects while encapsulating the logic required to access data sources.

```
┌─────────────────────────────────────────────────────────────────┐
│                        Client Components                         │
│                    (React, Next.js Pages)                        │
└─────────────────────────────────────────────────────────────────┘
                              │
                              │ HTTP Requests
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                         API Routes                               │
│                  (app/api/**/route.ts)                          │
└─────────────────────────────────────────────────────────────────┘
                              │
                              │ Method Calls
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                      Business Logic Layer                        │
│              (Services, Validators, Helpers)                     │
└─────────────────────────────────────────────────────────────────┘
                              │
                              │ Repository Methods
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                      Repository Layer                            │
│                   (lib/repositories/*)                           │
└─────────────────────────────────────────────────────────────────┘
                              │
                              │ Supabase Client
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                         Database                                 │
│                      (Supabase/PostgreSQL)                       │
└─────────────────────────────────────────────────────────────────┘
```

### Key Benefits

1. **Separation of Concerns**: Database logic is isolated from business logic
2. **Testability**: Repositories can be mocked for unit testing
3. **Maintainability**: Changes to database schema only affect repository layer
4. **Consistency**: Standardized data access patterns across the application
5. **Type Safety**: Centralized TypeScript interfaces for all database entities

## Important Constraints

### Server-Side Only

**Repositories are designed for server-side use only.** They should NOT be imported or used directly in:

- React Client Components (`'use client'`)
- Browser-executed code
- Any code that runs in the user's browser

**Why?**
- Repositories use the Supabase server client with elevated permissions
- Direct database access from the client bypasses security policies
- Exposing repository logic to the client creates security vulnerabilities

**Correct Usage:**
```typescript
// API Route (Server-side) - CORRECT
// app/api/agents/route.ts
import { agentRepository } from '@/lib/repositories';

export async function GET(request: Request) {
  const { data, error } = await agentRepository.findAllByUser(userId);
  return Response.json(data);
}
```

**Incorrect Usage:**
```typescript
// Client Component - INCORRECT
'use client'
import { agentRepository } from '@/lib/repositories'; // DON'T DO THIS

export function AgentList() {
  // This exposes database logic to the client
  const agents = await agentRepository.findAllByUser(userId);
}
```

### Exception: Server Components with Authenticated Supabase Client

In Next.js App Router, Server Components can use repositories if they inject an authenticated Supabase client. This is acceptable because Server Components execute on the server.

```typescript
// Server Component - Acceptable with proper client injection
import { AgentRepository } from '@/lib/repositories';
import { createServerComponentClient } from '@supabase/auth-helpers-nextjs';

export async function AgentPage() {
  const supabase = createServerComponentClient({ cookies });
  const agentRepo = new AgentRepository(supabase);
  const { data } = await agentRepo.findById(agentId, userId);
}
```

## Repository Structure

All repositories are located in `lib/repositories/` with the following structure:

```
lib/repositories/
├── index.ts                       # Barrel exports (repositories + types)
├── types.ts                       # Shared TypeScript interfaces and types
├── AgentRepository.ts             # Agent CRUD and status management
├── AgentConfigurationRepository.ts # Agent input values and run configuration
├── AgentLogsRepository.ts         # Agent execution output logs
├── AgentMetricsRepository.ts      # Agent performance metrics
├── AgentStatsRepository.ts        # Agent run statistics and costs
├── ArchiveRepository.ts           # Admin archiving: all-accounts counts, the run log, the run lifecycle, and per-user erasure/export (slice 3)
├── BillingEventRepository.ts      # Agent-platform billing history (billing_events): the Stripe webhook's two legacy inserts; not business_os_billing_events
├── ConfigRepository.ts            # System and reward configuration
├── ExecutionRepository.ts         # Agent execution records and token usage
├── ExecutionLogRepository.ts      # Step-by-step execution logs (legacy path)
├── LegacyBoostPackPurchaseRepository.ts # Agent-platform boost purchases (boost_pack_purchases): the Stripe webhook's legacy insert (FU-2)
├── MemoryRepository.ts            # Agent run memories
├── PaymentRefundRepository.ts     # Refund ledger (payment_refunds): Stripe refund find / insert / compare-and-set, scoped by user_id + transaction_id
├── PluginConnectionRepository.ts  # Plugin connection persistence (OAuth tokens, status)
├── ProcessedWebhookEventRepository.ts # Stripe webhook idempotency claim (processed_webhook_events); unscoped by design
└── SystemConfigRepository.ts      # System-wide settings configuration
```

## Repository Catalog

### AgentRepository
**Location:** `lib/repositories/AgentRepository.ts`

**Purpose:** Manages all agent-related database operations including CRUD operations, status transitions, and soft delete functionality.

**Key Responsibilities:**
- Create, read, update, delete agents
- Status management (draft → active → inactive)
- Soft delete with recovery capability
- Agent duplication
- Filtering by user and status

---

### ExecutionRepository
**Location:** `lib/repositories/ExecutionRepository.ts`

**Purpose:** Handles agent execution records and associated token usage data.

**Key Responsibilities:**
- Create and manage execution records
- Query executions by agent or user
- Pagination support for execution history
- Token usage aggregation and lookup
- Update execution logs with adjusted tokens
- Find running executions for concurrency checks

**Key Methods:**
| Method | Description |
|--------|-------------|
| `create(input)` | Create new execution record |
| `findById(id, userId)` | Get one of the caller's executions by ID |
| `findByAgentId(agentId, userId, options?)` | Get the caller's executions for an agent, with pagination |
| `updateLogs(id, userId, logs)` | Update one of the caller's execution rows (for adjusted tokens) |
| `findRunningByAgentId(agentId, userId)` | Find the caller's pending/running executions |
| `findForStatusQuery(options)` | Lightweight query for status polling, scoped to `options.userId` |
| `getTokenUsageByExecutionIds(ids, userId)` | Batch fetch the caller's token usage data |

Every read and write filters on `user_id`, and an empty user id is refused before any query (CLAUDE.md rule 4). Callers that pass the service role rely on this scope, since RLS does not apply to them.

---

### AgentMetricsRepository
**Location:** `lib/repositories/AgentMetricsRepository.ts`

**Purpose:** Provides access to agent intensity and performance metrics.

**Key Responsibilities:**
- Retrieve agent success rates
- Get execution counts and timing data
- Support for agent quality scoring

---

### ConfigRepository
**Location:** `lib/repositories/ConfigRepository.ts`

**Purpose:** Manages system-wide configuration and reward settings.

**Key Responsibilities:**
- Retrieve system configuration values
- Access reward configuration (credits, limits)
- Type-safe config value parsing

---

### MemoryRepository
**Location:** `lib/repositories/MemoryRepository.ts`

**Purpose:** Handles agent run memories for context persistence.

**Key Responsibilities:**
- Count memories per agent
- Retrieve memory records with pagination
- Support for memory-based agent features

---

### SystemConfigRepository
**Location:** `lib/repositories/SystemConfigRepository.ts`

**Purpose:** Manages system-wide settings from the `system_settings_config` table. Provides typed access to configuration values with category-based organization.

**Key Responsibilities:**
- Get config values by key or category
- Type-safe getters: `getString()`, `getNumber()`, `getBoolean()`
- Upsert config values with automatic category inference
- Convenience methods: `getRoutingConfig()`, `getAgentCreationConfig()`

**Key Methods:**
| Method | Description |
|--------|-------------|
| `getByKey(key)` | Get single config value |
| `getByCategory(category)` | Get all configs in a category |
| `getByCategoryAsMap(category)` | Get configs as key-value map |
| `getString(key, fallback)` | Get string value with fallback |
| `getNumber(key, fallback)` | Get number value with fallback |
| `getBoolean(key, fallback)` | Get boolean value with fallback |
| `set(key, value, category?, description?)` | Upsert config value |
| `getRoutingConfig()` | Get all routing-related settings |

---

### AgentStatsRepository
**Location:** `lib/repositories/AgentStatsRepository.ts`

**Purpose:** Manages agent run statistics from the `agent_stats` table. Used for cost estimation and execution tracking.

**Key Responsibilities:**
- Retrieve last run cost for balance estimation
- Increment execution statistics via RPC
- Support for agent cost prediction

**Key Methods:**
| Method | Description |
|--------|-------------|
| `getLastRunCost(agentId, userId)` | Get tokens used in last execution |
| `incrementStats(agentId, userId, success)` | Increment run counts via `increment_agent_stats` RPC |

---

### AgentConfigurationRepository
**Location:** `lib/repositories/AgentConfigurationRepository.ts`

**Purpose:** Manages agent input configurations from the `agent_configurations` table. Stores saved input values and execution state.

**Key Responsibilities:**
- Retrieve saved input values for agent execution
- Update execution status (for legacy path)
- Support for both test mode and production runs

**Key Methods:**
| Method | Description |
|--------|-------------|
| `getInputValues(agentId, userId)` | Get saved input values and schema |
| `updateStatus(id, status, completedAt?, durationMs?)` | Update execution status (legacy) |

---

### AgentLogsRepository
**Location:** `lib/repositories/AgentLogsRepository.ts`

**Purpose:** Manages agent execution output logs in the `agent_logs` table. Stores final execution results and outputs.

**Key Responsibilities:**
- Create execution log entries
- Store run output and full output data
- Track execution status (completed/failed)

**Key Methods:**
| Method | Description |
|--------|-------------|
| `create(input)` | Create new agent log entry |

**Input Interface:**
```typescript
interface CreateAgentLogInput {
  agent_id: string;
  user_id: string;
  run_output?: string | null;
  full_output?: Record<string, unknown> | null;
  status: 'completed' | 'failed';
  created_at?: string;
}
```

---

### PluginConnectionRepository
**Location:** `lib/repositories/PluginConnectionRepository.ts`

**Purpose:** Manages plugin connection records in the `plugin_connections` table. Handles OAuth token storage, connection status, and profile data.

**Key Responsibilities:**
- Query active/all connections for a user
- Upsert connections (insert or update on user_id + plugin_key conflict)
- Update connection status (disconnect, expire)
- Update profile data (merged by caller before writing)
- Find connections by JSONB profile data match (for webhook lookups)

**Key Methods:**
| Method | Description |
|--------|-------------|
| `findActiveByUser(userId)` | Get all active connections for a user |
| `findByUserAndPlugin(userId, pluginKey)` | Get connection by user and plugin (any status) |
| `findActiveByUserAndPlugin(userId, pluginKey)` | Get active connection by user and plugin |
| `existsByUserAndPlugin(userId, pluginKey)` | Check if connection exists |
| `findProfileData(userId, pluginKey)` | Get only the profile_data field |
| `findActiveByProfileData(pluginKey, match)` | Find connection by JSONB containment (no userId) |
| `findAllByUser(userId)` | Get all connections ordered by connected_at |
| `upsert(input)` | Upsert connection, forces status='active', adds timestamps |
| `updateStatus(userId, pluginKey, status, extra?)` | Update status with optional extra fields |
| `updateProfileData(userId, pluginKey, data)` | Write final merged profile data |
| `markExpired()` | Bulk mark expired active connections |

---

### ExecutionLogRepository
**Location:** `lib/repositories/ExecutionLogRepository.ts`

**Purpose:** Manages step-by-step execution logs in the `agent_execution_logs` table. Used primarily by the legacy execution path for granular logging.

**Key Responsibilities:**
- Create step-by-step log entries during execution
- Track execution phases (documents, prompt, validation, etc.)
- Support for execution debugging and audit trail

**Key Methods:**
| Method | Description |
|--------|-------------|
| `create(input)` | Create new execution log entry |

**Input Interface:**
```typescript
interface CreateExecutionLogInput {
  execution_id: string;
  agent_id: string;
  user_id: string;
  timestamp: string;
  level: 'info' | 'warning' | 'error';
  message: string;
  phase: 'documents' | 'prompt' | 'validation' | string;
}
```

---

### ArchiveRepository
**Location:** `lib/repositories/ArchiveRepository.ts`

**Purpose:** Data access for the Admin Archiving module (`/admin/archiving`). Reads the archivable sources — today only `audit_trail` — across **all accounts** for the admin overview. See [ADMIN_ARCHIVING_MODULE_REQUIREMENT.md](/docs/requirements/ADMIN_ARCHIVING_MODULE_REQUIREMENT.md).

**Service role, intentionally:** it uses `supabaseServer` and has no `user_id` filter, because the admin overview counts every account's rows. Its all-accounts and run methods are called only from `requireAdmin`-gated routes (`app/api/admin/archiving/**`); its two per-user methods only from `AuditTrailService` erasure and export (slice 3), and they are scoped by their `userId` argument (Rule 4), so they carry no suffix. Methods that read account data across accounts (`audit_trail`, `archived_records`) are suffixed `…AllAccounts` so the missing user scope is visible at every call site. Methods over `archive_runs` (the run log) have plain names: that table holds no account data and has no `user_id` at all.

**Key Responsibilities:**
- Count rows, and rows older than a cutoff, with `count: 'exact', head: true` (no row content is read)
- Return an error — never `0` — when the database gives no count
- Read the run log with a named column list; never select `archived_records.payload`, except `listArchivedForUser` for the person's own export (no admin route or UI reads it, AC-14)

**Key Methods:**
| Method | Description |
|--------|-------------|
| `countAuditTrailAllAccounts()` | Total `audit_trail` rows |
| `getOldestAuditTrailCreatedAtAllAccounts()` | `created_at` of the oldest `audit_trail` row (null when empty) |
| `countAuditTrailBeforeAllAccounts(cutoff)` | Rows with `created_at` before the cutoff (the archive-eligible count) |
| `countArchivedAllAccounts(source)` | Rows of one source now in `archived_records` (slice 2a) |
| `listRuns({ limit })` | The newest `archive_runs` rows, newest first, 20 by default (slice 2a) |
| `getLatestCutoff(source)` | The latest cutoff among **succeeded** runs of a source (everything before it is archived), or null (slice 2a) |
| `takeOverStaleRuns(now, staleAfterMs)` | Flips `running` runs with no sign of life for 5 minutes to `partial` / `interrupted` (two plain updates); returns their ids (slice 2b) |
| `createRun({ source, retentionDays, cutoff, startedBy })` | Inserts a `running` run, field by field; `conflict` when one is already running for the source (the partial unique index) (slice 2b) |
| `claimRunForContinue(runId, now)` | Moves a `partial` or `failed` run back to `running` and writes `last_batch_at`; `not_continuable` for any other id, `conflict` if another run is running (slice 2b) |
| `runBatchAllAccounts(source, runId, cutoff, batchSize)` | Moves one batch through the source's database function (`archive_audit_trail_batch`) with the run's **stored** cutoff; returns three counts, never content (slice 2b) |
| `finishRun(runId, { status, errorCode, now })` | Ends a `running` run as `succeeded`, `partial` or `failed`; zero rows is an error (slice 2b) |
| `deleteArchivedForUser(userId)` | GDPR erasure: deletes every archived row of one account, of any source. Refuses a non-UUID before any query; one filter (`user_id`), no `select`; returns the count, and a missing count is an error (slice 3) |
| `listArchivedForUser(userId, source)` | GDPR export: one account's archived rows of one source (`source_id`, `payload`, `archived_at`), newest first, read in 1,000-row pages. The only method that selects `payload` (slice 3) |

**Writes (slice 2b).** It writes `archive_runs` only. Rows of `audit_trail` and `archived_records` move **only** through the database function, which copies, deletes and records a batch in one transaction and refuses a run that is not `running` with exactly the stored cutoff. The function name lives in this server-only file, never in the client-safe registry. The callers are `POST /api/admin/archiving/runs` and its runner `lib/archiving/server/runArchive.ts`, both behind `requireAdmin`; the route's source test pins that the runner is the only caller of `runBatchAllAccounts` and the route the only caller of the runner, after its runs-enabled check. **Per-user (slice 3).** `deleteArchivedForUser` is the one other write: a delete by one account's `user_id`, no payload. Both per-user methods are called only by `AuditTrailService.anonymizeUserData` / `exportUserData`, whose callers must pass the authenticated or admin-verified account id, never a request-body value (the argument is the tenant boundary on a service-role path).

### ProcessedWebhookEventRepository
**Location:** `lib/repositories/ProcessedWebhookEventRepository.ts`

**Purpose:** The Stripe webhook's idempotency claim on `processed_webhook_events`: one row per Stripe event id, `processing` → `completed`, or `failed` so that Stripe's next delivery may reclaim it. Moved out of `app/api/stripe/webhook/route.ts` with no behaviour change (CF-5 PR 1, [workplan](/docs/workplans/BUSINESS_OS_WEBHOOK_CONNECT_REPOSITORIES_WORKPLAN.md) §7.3.2).

**Key Methods:**
| Method | Description |
|--------|-------------|
| `findClaim(eventId)` | `event_id, status` of the claim, or null |
| `insertClaim(row)` | New `processing` claim; a `23505` comes back as the same error object (another delivery won) |
| `reclaimFailed(eventId)` | A `failed` claim back to `processing` |
| `complete(eventId)` | `completed`; reached only through the route's `completeClaim()` (source guard) |
| `markFailed(eventId, message)` | Releases the claim after a handler threw |

#### Pattern: unscoped by design, owner proven by the caller (Stripe webhook repositories)

The Stripe webhook runs on the service role with no user session, and its queries are keyed by Stripe ids or by rows it already loaded, not by a session user. The repositories it uses (this one first; the invoice, money-row, plan and booking methods followed in CF-5 PRs 2 to 4, the legacy tables in PR 5) therefore carry methods **without a `user_id` filter**, as an exception to Rule 4. The exception is bounded:

- **Section header.** Such methods sit in one section per class, headed `// Stripe webhook: keyed by Stripe ids or rows the route has already proved owned (⟨unscoped-by-design⟩)`.
- **Marker and owner check named.** Each method's doc comment carries `⟨unscoped-by-design⟩` and names what replaces the owner filter. Either the key is a Stripe id from a signature-verified event, which a business cannot forge, or the row was proved to belong to the sending connected account before the call (the route's `accountOwns`). Adding a `user_id` filter there would change the query, and these moves are behaviour-preserving.
- **Tested.** Each such method has a unit test asserting that it adds no owner filter, so a later "fix" that adds one has to change the test on purpose.
- **Fixed shape.** Column lists are module constants (a closed union type). Inserts take a typed row that the caller passes as an object literal (or with `satisfies`), so an extra key fails `tsc`. There is no generic patch or update method: each update is a named transition with its patch fixed in the repository (SA Q-3 / C-3 of the workplan; `tenant-isolation-guard` Step 3).
- **Errors passed through.** Methods return supabase-js's own `{ data, error }`, the same error object, so callers keep reading `error.code`. They do not catch, so a query that rejects still fails the webhook and Stripe retries. They log only where SA ruled it; otherwise the route logs what it acts on, with the correlation and Stripe event ids. The one ruling so far: `PaymentInvoiceRepository.findByStripeInvoiceId` logs any error except PostgREST's "no row" (`PGRST116`), which is a routine miss for the webhook (workplan SA C-5 / Q-5). `BusinessProfileRepository.findLanguage`, reused for the failed-payment activity, logs a returned error and no longer catches either (SA CR-P2-1); its other caller, the inviter notification, wraps it in `settle()`, which catches.

**`PaymentInvoiceRepository` webhook section (CF-5 PR 2).** `findByIdUnscoped`, `recordStripeInvoiceId`, `markPaidFromStripeInvoice`, `markPaidFromCheckout`, `setStatusFromStripe(id, 'overdue' | 'cancelled')`, `recordStripeDocuments` and `readFieldsUnscoped(id, RECEIPT | FAILED_ACTIVITY)`, plus the reused `findByStripeInvoiceId(id, columns = '*')`. The two lookups return a row the route then checks with `accountOwns`; every write and every later read happens only after that check. `noBookingGuess.guard` pins that the paid handler writes the table through `recordStripeInvoiceId` and `markPaidFromStripeInvoice` only, and that neither writes `booking_id`.

**`PaymentTransactionRepository` webhook section and `PaymentRefundRepository` (CF-5 PR 3).** Seven `payment_transactions` methods:
- `findFirstByStripeReference(ref, DISPUTE | REFUND)` keeps the inline order `select` → `limit(1)` → `eq` on the payment intent, or on the charge when there is no intent, and returns an array.
- `recordDisputeState(id, { status, metadata })` fixes its key set. The dispute metadata is built in the route (SA ruling on PR3-D4).
- `findByPaymentIntentId(pi, ID | ATTACH)` serves the `payment_intent.succeeded` dedupe and the `invoice.paid` (#257) lookup.
- `attachToInvoice(id, invoiceId)` writes `invoice_id` only.
- `findSettledIdForInvoice(invoiceId)` is the `invoice.paid` dedupe.
- `insertFromWebhook(row)` and `insertFromWebhookReturningId(row)` take the typed `NewWebhookTransactionRow`, which the route passes as an object literal.

The new `PaymentRefundRepository` has one method, `upsertFromStripe(row)`, which takes the typed `NewStripeRefundRow` and upserts with `onConflict: 'processor_refund_id'`.

> **Superseded 2026-10-14** (Stripe Connect refund webhook fix, [requirement](/docs/requirements/STRIPE_CONNECT_REFUND_WEBHOOK_REQUIREMENT.md) FR 13). `upsertFromStripe` is removed. `PaymentRefundRepository` now has three methods, all scoped by `user_id` **and** `transaction_id` (no `⟨unscoped-by-design⟩` exception): `findForStripeRefund` (two plain reads), `insertFromStripe` (a plain insert, no ON CONFLICT) and `applyStripeRefundState` (a compare-and-set update with `{ count: 'exact' }`, a closed patch type, no `.or()` and no `.select()`). The refund path now proves the owner with `accountOwns` first, so the FU-3 note below applies to the dispute path only.

Every insert (the plan-period one included) and the attach run after `accountOwns` on the owner they write. The **dispute and refund paths have no `accountOwns`** (FU-3). The payment row is found by a Stripe payment intent or charge id from a signature-verified event, and the refund's owner fields are copied from that row. The upsert's conflict target is Stripe's refund id. This is safe as long as Stripe ids cannot be forged by a connected account. An owner comparison there is tracked defence in depth (FU-3), not part of this behaviour-preserving move.

**Plans and bookings (CF-5 PR 4).** The webhook's plan and booking queries, and the five that `lib/payments/bindPlanSubscription.ts` ran directly on `supabaseServer`, moved behind three existing repositories. None of these methods takes a column argument: each column list is fixed inside its method. Queries that already had a `user_id` filter keep it, in a second section per class headed `// Stripe webhook and plan binding: owner-scoped (CF-5 PR 4)`, without the marker.
- `PaymentPlanSubscriptionRepository`: `findEndStateBySubscriptionId` and `endFromStripe(id, 'completed' | 'cancelled')`, both unscoped (the plan is found by the event's Stripe subscription id and proved owned with `accountOwns` before the write). These two names are fixed: the webhook harness and `fix1Ownership.qa` delegate to them by name.
- `PaymentPlanRepository`, unscoped: `findInstallmentIdByStripeInvoiceId`, `markPeriodPaidFromStripe`, `findNextPendingPeriod` (the plan was proved owned first), and, for the binder, `countProjectedPeriods` (a head-only count) and `insertProjectedPeriods(rows)`, which takes the typed `NewProjectedPeriodRow` carrying the owner the binder's caller proved. Owner-scoped: `cancelOpenPeriodsForEndedPlan(userId, subscriptionId)` and the binder's `findOldestActivePlanIdForService(userId, serviceId)`. The webhook passes Stripe's subscription id to the first one, so it never matches today (F-3, a reported bug kept as it is).
- `SchedulingBookingRepository`, unscoped: `markPaidUnscoped` and `markPaidAndConfirmIfPending` (the booking id comes from an invoice proved owned; the booking's own owner is not re-checked, FU-4). Owner-scoped: `markPaidForOwner` (plan period), `markPaidForOwnerCounted` (Connect checkout for a booking, Fix-1 F-2; `{ count: 'exact' }`, so `0` means a foreign id), and the binder's `linkPaymentPlan` and `findContactIdForOwner`. These set `payment_status` and never filter on it.

Same error handling as above: no try/catch, no logging. These are not in the `index.ts` barrel, as the three repositories were not before.

**Agent-platform legacy tables and the account-owner lookup (CF-5 PR 5).** The webhook's last 11 queries, and `resolveAccountOwner`'s two, moved behind repositories. After PR 5 `app/api/stripe/webhook/route.ts` issues no query of its own and builds no repository; it imports `supabaseServer` only to hand it to `pilotCreditsToTokens`, `QuotaAllocationService` and `resolveAccountOwner` (SA Q-2). `routerPlacement.guard` pins that: no `.from`/`.rpc` call (`Array.from`/`Buffer.from` only while those names are the globals); from `@/lib/supabaseServer` only the plain, unrenamed `supabaseServer`, used only as those three helpers' argument; no other client; no repository class named; repository modules imported only by plain named static imports (no namespace, default or `as`-renamed import, by the `@/lib/repositories` alias or a relative path, and no `import()`/`require()` of a repository or supabase module); and every repository singleton used only as the receiver of a direct method call (no alias).
- `UserSubscriptionRepository`, owner-scoped (`// Stripe webhook, agent-platform legacy: owner-scoped (CF-5 PR 5)`): `findDunningState`, `recordPaymentFailure`, `findBalance`, `applyBoostPackBalance`, `mirrorStripeStatus`, `markCanceled`. Each keeps `.eq('user_id', userId)`; the id is `metadata.user_id` on a platform Stripe object our own agent-platform checkout created, never a connected account's metadata.
- `SystemConfigRepository.findRawValue(key)`: `select('value')·eq('key')·maybeSingle`, the key a closed set. A platform-wide table with no owner column (`tenant-isolation-guard` Step 5).
- `CreditTransactionRepository.insertReturningId(row)`: the boost-pack ledger row, the repository's only write (typed `NewLegacyBoostCreditRow`).
- New `BillingEventRepository.insert(row)` (agent-platform `billing_events`, the dunning and cancellation rows kept exactly as written inline) and `LegacyBoostPackPurchaseRepository.insert(row)` (`boost_pack_purchases`). Both default to `supabaseServer` and are in the barrel.
- `StripeConnectRepository.findOwnerIdByStripeAccountId` and `PluginConnectionRepository.listByPluginKey('stripe')` (`user_id, profile_data, status`, any status: not `findActiveByProfileData`). Unscoped because the owner is their output; the resolver builds both on the client it is handed, and turns a returned error into FU-5's throw.

These paths are agent-platform code kept as they are (FU-1 dead dunning, FU-2 boost checkout, FU-6 status mirror); do not extend them. Same error handling: no try/catch, no logging.

## Type Definitions

All shared types are centralized in `lib/repositories/types.ts`:

| Type | Description |
|------|-------------|
| `Agent` | Core agent entity with all fields |
| `AgentStatus` | Status union type: `'draft' \| 'active' \| 'inactive' \| 'deleted' \| 'archived'` |
| `Execution` | Agent execution record with logs |
| `ExecutionStatus` | Execution status: `'pending' \| 'running' \| 'completed' \| 'failed' \| 'success' \| 'error'` |
| `ExecutionStatusRecord` | Lightweight execution record for status polling |
| `ExecutionLogs` | Structured execution log data |
| `ExecutionTokensUsed` | Token consumption with intensity adjustment |
| `TokenUsage` | Token consumption record |
| `SharedAgent` | Shared agent template entity |
| `AgentMetrics` | Performance metrics snapshot |
| `SystemSettingsConfig` | System configuration entry |
| `AgentStats` | Agent run statistics |
| `AgentConfiguration` | Agent input values configuration |
| `AgentLog` | Agent execution output log |
| `ExecutionLog` | Step-by-step execution log entry |
| `CreateExecutionInput` | Input for creating execution records |
| `CreateAgentLogInput` | Input for creating agent logs |
| `CreateExecutionLogInput` | Input for creating execution logs |
| `UpsertPluginConnectionInput` | Input for upserting plugin connections |
| `AgentRepositoryResult<T>` | Standard result wrapper with error handling |

## Usage Patterns

### Importing Repositories

```typescript
// Import singleton instances for convenience
import {
  agentRepository,
  configRepository
} from '@/lib/repositories';

// Or import classes for custom client injection
import {
  AgentRepository,
  ExecutionRepository
} from '@/lib/repositories';

// ExecutionRepository has no singleton: the client is a required argument
// (RLS slice 2c-1). Pass the caller's cookie client, or the service role where
// that is intended and documented.
const executions = new ExecutionRepository(await createAuthenticatedServerClient());
```

### Standard Result Pattern

All repository methods return a consistent result structure:

```typescript
interface AgentRepositoryResult<T> {
  data: T | null;
  error: Error | null;
}

// Usage
const { data: agent, error } = await agentRepository.findById(id, userId);
if (error) {
  console.error('Failed to fetch agent:', error);
  return;
}
// Use agent safely
```

### Dependency Injection

Repositories support Supabase client injection for testing and flexibility:

```typescript
// Use default client (singleton)
const agents = await agentRepository.findAllByUser(userId);

// Inject custom client (e.g., for testing or different auth context)
const customRepo = new AgentRepository(customSupabaseClient);
const agents = await customRepo.findAllByUser(userId);
```

## Best Practices

1. **Always use repositories for database access** - Never write direct Supabase queries in API routes or services

2. **Handle errors consistently** - Check the `error` property before using `data`

3. **Use singleton instances** - Import from `@/lib/repositories` for standard operations

4. **Inject clients when needed** - Use class constructors for custom auth contexts or testing

5. **Keep repositories focused** - Each repository should manage one entity type

6. **Add new methods to existing repositories** - Before creating a new repository, check if the operation fits an existing one

7. **Document complex queries** - Add JSDoc comments for non-trivial database operations

## Logging Integration

All repositories integrate with the application's logging system following the guidelines in `docs/SYSTEM_LOGGING_GUIDELINES.md`.

### Logger Setup

Each repository initializes a Pino logger in its constructor and uses the server-side Supabase client:

```typescript
import { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';
import { createLogger, Logger } from '@/lib/logger';

export class AgentRepository {
  private supabase: SupabaseClient;
  private logger: Logger;

  constructor(supabaseClient?: SupabaseClient) {
    this.supabase = supabaseClient || defaultSupabase;
    this.logger = createLogger({ service: 'AgentRepository' });
  }
}
```

**Important:** All repositories must use `supabaseServer` from `@/lib/supabaseServer`, NOT the browser client from `@/lib/supabaseClient`. The browser client will fail when called from API routes.

### Method-Level Logging Pattern

For operations that require detailed logging (creates, updates, deletes, complex queries), use child loggers with method context:

```typescript
async create(input: CreateAgentInput): Promise<AgentRepositoryResult<Agent>> {
  const methodLogger = this.logger.child({ method: 'create', userId: input.user_id });
  const startTime = Date.now();

  try {
    methodLogger.debug({ agentName: input.agent_name }, 'Creating agent');

    const { data, error } = await this.supabase
      .from('agents')
      .insert({ ... })
      .select()
      .single();

    if (error) throw error;

    const duration = Date.now() - startTime;
    methodLogger.info({ agentId: data.id, duration }, 'Agent created');

    return { data, error: null };
  } catch (error) {
    const duration = Date.now() - startTime;
    methodLogger.error({ err: error, duration }, 'Failed to create agent');
    return { data: null, error: error as Error };
  }
}
```

### Logging Levels

| Level | When to Use | Example |
|-------|-------------|---------|
| `debug` | Start of operations, intermediate steps | `'Creating agent'`, `'Validating status transition'` |
| `info` | Successful completions, important state changes | `'Agent created'`, `'Agent status updated'` |
| `warn` | Recoverable issues, validation failures | `'Invalid status transition'`, `'Agent not found'` |
| `error` | Operation failures, exceptions | `'Failed to create agent'`, `'Database error'` |

### Performance Tracking

All significant operations should track duration for performance monitoring:

```typescript
const startTime = Date.now();
try {
  // ... operation
  const duration = Date.now() - startTime;
  methodLogger.info({ count: data.length, duration }, 'Fetched executions');
} catch (error) {
  const duration = Date.now() - startTime;
  methodLogger.error({ err: error, duration }, 'Failed to fetch executions');
}
```

### Logging Guidelines by Repository

| Repository | Key Logged Operations |
|------------|----------------------|
| `AgentRepository` | create, updateStatus, softDelete, hardDelete, restore, duplicate, updateDetails |
| `ExecutionRepository` | create, findByAgentId, updateLogs, findRunningByAgentId, findForStatusQuery |
| `AgentMetricsRepository` | findByAgentId |
| `ConfigRepository` | getSystemConfig (on cache miss) |
| `MemoryRepository` | findByAgentId (on large queries) |
| `SystemConfigRepository` | getByKey, getByCategory, set, setMultiple, delete |
| `AgentStatsRepository` | getLastRunCost, incrementStats |
| `AgentConfigurationRepository` | getInputValues, updateStatus |
| `AgentLogsRepository` | create |
| `PluginConnectionRepository` | upsert |
| `ExecutionLogRepository` | create |

### Client-Side Logging

For client components that use repositories via API routes, use `clientLogger` from `@/lib/logger/client`:

```typescript
'use client'
import { clientLogger } from '@/lib/logger/client';

export function AgentDetailPage({ agentId }: Props) {
  useEffect(() => {
    clientLogger.setContext({ component: 'AgentDetailPage', agentId });
    clientLogger.info('Page mounted');

    return () => {
      clientLogger.debug('Page unmounted');
      clientLogger.clearContext();
    };
  }, [agentId]);

  const handleSave = async () => {
    clientLogger.debug('Saving agent', { agentId });
    try {
      await fetch(`/api/agents/${agentId}`, { method: 'PUT', ... });
      clientLogger.info('Agent saved successfully');
    } catch (error) {
      clientLogger.error('Failed to save agent', error);
    }
  };
}
```

## Client API Layer

For client components (`'use client'`), use the **Client API service** instead of making raw `fetch` calls. This provides type-safe access to all agent-related operations.

**Location:** `lib/client/agent-api.ts`

### Available Services

| Service | Description |
|---------|-------------|
| `agentApi` | Agent CRUD, status updates, executions, memory count |
| `systemConfigApi` | Access system configuration values |

### Usage Example

```typescript
'use client'
import { agentApi } from '@/lib/client/agent-api';

export function AgentDetailPage({ agentId, userId }: Props) {
  const fetchAgent = async () => {
    // Get agent with automatic plugin token refresh
    const result = await agentApi.getById(agentId, userId);
    if (result.success && result.data) {
      setAgent(result.data.agent);
    }
  };

  const fetchExecutions = async () => {
    // Get executions with server-side token enrichment
    const result = await agentApi.getExecutions(agentId, userId, { includeTokens: true });
    if (result.success) {
      setExecutions(result.data);
    }
  };
}
```

### Client API Methods

**agentApi:**
| Method | Description |
|--------|-------------|
| `getById(agentId, userId)` | Get agent details (also triggers plugin token refresh) |
| `update(agentId, userId, data)` | Update agent fields |
| `delete(agentId, userId)` | Soft delete an agent |
| `updateStatus(agentId, userId, status)` | Pause or activate agent |
| `duplicate(agentId, userId)` | Create a copy of the agent |
| `getExecutions(agentId, userId, options?)` | Get executions with optional token enrichment |
| `getMemoryCount(agentId, userId)` | Get count of agent memories |

## API Routes Using Repositories

The following API routes use the repository layer. **Client components should use the Client API service above rather than calling these directly.**

| Route | Method | Repository | Description |
|-------|--------|------------|-------------|
| `/api/agents` | GET | `agentRepository.findAllByUser()` | List agents with optional status filter |
| `/api/agents/[id]` | GET | `agentRepository.findById()` | Get single agent + plugin token refresh |
| `/api/agents/[id]` | PUT | `agentRepository.updateDetails()` | Update agent |
| `/api/agents/[id]` | DELETE | `agentRepository.softDelete()` | Soft delete agent |
| `/api/agents/[id]/status` | POST | `agentRepository.updateStatus()` | Update agent status |
| `/api/agents/[id]/duplicate` | POST | `agentRepository.duplicate()` | Duplicate agent |
| `/api/agents/[id]/executions` | GET | `ExecutionRepository(supabaseServer).findByAgentId()` | Get executions with token enrichment |
| `/api/agents/[id]/memory/count` | GET | `memoryRepository.countByAgentId()` | Get memory count |
| `/api/run-agent` | POST | Multiple repositories | Execute agent (uses 7 repositories) |
| `/api/run-agent` | GET | `ExecutionRepository(client).findForStatusQuery()` | Get execution status |
| `/api/system-config` | GET | `systemConfigRepository.getByKeys()` | Get allow-listed system config (signed-in) |

**`/api/run-agent` POST uses:**
- `agentRepository.findById()` - Fetch agent
- `agentStatsRepository.getLastRunCost()` - Estimate cost
- `agentStatsRepository.incrementStats()` - Track execution stats
- `agentConfigurationRepository.getInputValues()` - Get saved inputs
- `ExecutionRepository(client).create()` - Create execution record
- `ExecutionRepository(client).updateLogs()` - Store adjusted tokens
- `agentLogsRepository.create()` - Log execution output
- `executionLogRepository.create()` - Step-by-step logs (legacy path)
- `systemConfigRepository.getBoolean()` - Check pilot enabled

**Direct fetch (use only when Client API doesn't cover your use case):**
```typescript
'use client'

// Prefer this (type-safe, handles auth headers automatically):
const result = await agentApi.getById(agentId, userId);

// Instead of this (manual, error-prone):
const response = await fetch(`/api/agents/${agentId}`, {
  headers: { 'x-user-id': userId }
});
const data = await response.json();
```

## Adding New Repositories

When creating a new repository:

1. Create the file in `lib/repositories/`
2. Add types to `types.ts`
3. Export from `index.ts`
4. Follow the established patterns:
   - Constructor with Supabase client injection. Never default to the browser client (`@/lib/supabaseClient`): on the server it runs as `anon` (C-7 guard, `lib/repositories/__tests__/anon-default-repositories.guard.test.ts`)
   - Logger initialization with service name
   - Consistent `AgentRepositoryResult<T>` return type
   - Export both class and singleton instance
5. Add logging for significant operations following the patterns above

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-02-13 | Added `PluginConnectionRepository` | Extracted all direct Supabase queries from `UserPluginConnections` into a dedicated repository with 11 methods. Deleted legacy `lib/plugins/savePluginConnection.ts`. Added `UpsertPluginConnectionInput` type. |
| 2026-02-13 | Extracted `OAuthTokenService` | Moved OAuth HTTP plumbing (`exchangeCodeForTokens`, `refreshAccessToken`, `fetchUserProfile`, `calculateExpiresAt`) from `UserPluginConnections` into `lib/services/OAuthTokenService.ts`. Consolidated duplicated PKCE logic. |
| 2026-02-13 | Cleaned up `UserPluginConnections` | Removed dead code (`hasPluginPermission`, `cleanupExpiredConnections`), removed `getPluginDisplayName` hack, replaced all `any` types with proper types (`NextRequest`, `Record<string, unknown>`), extracted `audit()` helper with static import, added bounded token validation cache (max 100 entries). |
| 2026-09-26 | `ArchiveRepository`: archive-side reads | Admin Archiving slice 2a: `countArchivedAllAccounts`, `listRuns`, `getLatestCutoff` over the new `archived_records` / `archive_runs` tables; still read-only. Naming rule clarified: `…AllAccounts` for account data, plain names for the run log |
| 2026-09-26 | Added `ArchiveRepository` | Admin Archiving slice 1: three read-only, all-accounts count methods over `audit_trail`, service role documented. Added to the structure tree and the catalog. |
| 2026-09-27 | `ArchiveRepository`: per-user erasure and export | Admin Archiving slice 3: `deleteArchivedForUser` (GDPR erasure deletes archived rows, C-8) and `listArchivedForUser` (GDPR export, the one `payload` read), both scoped by `userId` and refusing a non-UUID |
| 2026-09-26 | `ArchiveRepository`: run lifecycle | Admin Archiving slice 2b: `takeOverStaleRuns`, `createRun`, `claimRunForContinue`, `runBatchAllAccounts` (through `archive_audit_trail_batch`), `finishRun`. The repository now writes `archive_runs`; archive rows move only through the database function |
| 2026-10-07 | Added `ProcessedWebhookEventRepository` | CF-5 PR 1: the Stripe webhook's claim queries (five) moved behind a repository with exact chains. Recorded the "unscoped by design, owner proven by the caller" pattern for the webhook repositories (SA C-6) |
| 2026-10-08 | `PaymentInvoiceRepository`: Stripe webhook section | CF-5 PR 2: the webhook's 14 `payment_invoices` queries moved behind seven new purpose methods and the reused `findByStripeInvoiceId` (now quiet on `PGRST116`, SA C-5); the `business_profiles` language read reuses `BusinessProfileRepository.findLanguage`. "Errors passed through" reworded (SA CR-P1-1) |
| 2026-10-08 | `PaymentTransactionRepository`: Stripe webhook section; added `PaymentRefundRepository` | CF-5 PR 3: the webhook's 11 `payment_transactions` queries and its `payment_refunds` upsert moved behind seven purpose methods and `upsertFromStripe`, with exact chains and typed insert rows. Added to the structure tree; recorded that the dispute and refund paths have no `accountOwns` (FU-3) |
| 2026-10-08 | Plans and bookings: `PaymentPlanRepository`, `PaymentPlanSubscriptionRepository`, `SchedulingBookingRepository` | CF-5 PR 4: the webhook's 4 `payment_plan_installments`, 2 `payment_plan_subscriptions` and 4 `scheduling_bookings` queries, and `bindPlanSubscription`'s 5 direct `supabaseServer` queries, moved behind 15 purpose methods with exact chains. Queries that had a `user_id` filter keep it, in an owner-scoped section; F-3 and the Fix-1 / Fix-1b scoping are unchanged |
| 2026-10-09 | Legacy tables and the owner lookup; added `BillingEventRepository`, `LegacyBoostPackPurchaseRepository` | CF-5 PR 5: the webhook's 11 agent-platform queries (`user_subscriptions` 6, `billing_events` 2, `credit_transactions`, `boost_pack_purchases`, `system_settings_config`) and `resolveAccountOwner`'s 2 reads moved behind 12 purpose methods with exact chains (10 for the route, `BillingEventRepository.insert` serving both its inserts; 2 for the resolver). The webhook route now issues no query of its own. `CreditTransactionRepository` gains its one write. Added to the structure tree |
| 2026-10-14 | `PaymentRefundRepository`: upsert replaced by three scoped methods | Stripe Connect refund webhook fix (FR 13, SA-6): `upsertFromStripe` and its `⟨unscoped-by-design⟩` exception removed; `findForStripeRefund`, `insertFromStripe` and `applyStripeRefundState` added, scoped by `user_id` + `transaction_id`. Structure tree and the CF-5 PR 3 note updated |
| 2026-10-14 | Agent sharing switched off; `ExecutionRepository` singleton removed | RLS slice 2c-1 (user decision BQ-2): removed `SharedAgentRepository`, the `sharedAgentApi` and `metricsApi` client services, and the deleted `/api/shared-agents`, `/api/shared-agents/exists` and `/api/agents/[id]/metrics` routes from this doc. `ExecutionRepository` now takes a required client (no browser-client default, no singleton). Noted the C-7 guard under Adding New Repositories |
| 2026-12-01 | `ExecutionRepository`: every method scoped to the caller | X-6: `findById`, `findByAgentId`, `updateLogs` and `getTokenUsageByExecutionIds` take a required `userId` and filter on `user_id`; the unused `countByAgentId` and `findRecentByAgentId` removed. Method table updated |
