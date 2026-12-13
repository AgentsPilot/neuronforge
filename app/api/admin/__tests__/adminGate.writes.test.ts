/**
 * Slice 1 — every anonymous WRITE and destructive ACTION under /api/admin is
 * admin-only.
 *
 * ── What this proves, and why the denial assertions are the point ──────────
 * Before this slice, 21 of the 22 handlers below accepted a **fully anonymous**
 * request. Anyone on the internet who knew a URL could rewrite platform-wide
 * pricing tiers, credit rewards, model-routing weights and system limits;
 * trigger a bulk background job; mutate stored agent memory; and re-send
 * platform communications. The 22nd (the admin-users settings route, since
 * deleted) accepted any signed-in customer — and one of its two handlers was a
 * GET that WROTE.
 *
 * A happy-path test would have passed on all of that. So the load-bearing
 * assertions here are the four denial cases, and in particular the one that
 * checks **nothing happened before the gate**: `mockTablesTouched` must be
 * empty on every denial, bar the one refusal row `requireAdmin` itself records
 * on the 403 (see the note above the 403 case). A route that returns 403
 * *after* running its query has satisfied its status code and leaked its data
 * anyway.
 *
 * ── The four denial cases, and why each exists ─────────────────────────────
 *   1. signed out                → 401  (FR-4)
 *   2. signed in, not an admin   → 403  (FR-4)
 *   3. the admin check THROWS    → 403, never 500 — fail closed (FR-3)
 *   4. the auth lookup THROWS    → 401, never 500 — fail closed (FR-3)
 *
 * Cases 3 and 4 matter more than they look. `components/admin/AdminCalibrationTrigger.tsx`
 * probes an admin route and hides itself on 401/403; if a failing admin check
 * produced a 500 instead, that component would render for non-admins. The
 * gate's contract is that it never converts an authorization outcome into a
 * server error.
 *
 * ── Deliberately NOT tested here ───────────────────────────────────────────
 * Handler behaviour beyond the gate. Slice 1 changes only who may enter; the
 * bodies are untouched, and slice 1L (logging conformance) uses this file
 * UNCHANGED as its regression oracle. If a test here needs editing in 1L, 1L
 * changed control flow and is no longer a logging-only diff.
 *
 * @see docs/workplans/admin-authz-unification.md — Slice 1
 */

import { NextRequest } from 'next/server';

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockIsAdmin = jest.fn();
jest.mock('@/lib/services/AdminAccessService', () => ({
  AdminAccessService: {
    getInstance: () => ({ isAdmin: (...args: unknown[]) => mockIsAdmin(...args) }),
  },
}));

/** Every logger call made during a request, so denials can be inspected (FR-6). */
const loggedArgs: unknown[] = [];
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => {
    const rec = (...args: unknown[]) => {
      loggedArgs.push(...args);
    };
    const logger: Record<string, unknown> = { info: rec, warn: rec, error: rec, debug: rec };
    logger.child = () => logger;
    return logger;
  };
  return { createLogger: () => make() };
});

/**
 * Tables touched, in order. THE assertion of this file: on a denial this must
 * be empty, proving the gate ran before any data access (FR-5).
 */
const mockTablesTouched: string[] = [];

/** A PostgREST-ish builder that accepts any chain and resolves empty. */
const builder = (): unknown =>
  new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') {
          return (resolve: (v: unknown) => void) =>
            resolve({ data: [], error: null, count: 0 });
        }
        return () => builder();
      },
    }
  );

const fakeClient = () => ({
  from: (table: string) => {
    mockTablesTouched.push(table);
    return builder();
  },
  rpc: (fn: string) => {
    mockTablesTouched.push(`rpc:${fn}`);
    return builder();
  },
  // Storage removals (test-account cleanup, SA-9): recorded as a touch.
  storage: {
    from: (bucket: string) => ({
      remove: () => {
        mockTablesTouched.push(`storage:${bucket}`);
        return Promise.resolve({ data: [], error: null });
      },
    }),
  },
  auth: {
    admin: {
      listUsers: () => {
        mockTablesTouched.push('auth.admin.listUsers');
        return Promise.resolve({ data: { users: [] }, error: null });
      },
    },
  },
});

jest.mock('@supabase/supabase-js', () => ({ createClient: () => fakeClient() }));

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: fakeClient() }));

/*
 * `lib/supabaseAdmin` THROWS at module load when the Supabase address or the
 * service-role key is unset, and admin routes import it at module scope
 * (execution-tiers, storage-tiers among them).
 *
 * Mocked rather than papered over with an env stub, because this test's whole
 * claim is "no data access happened" — a real client here could not make that
 * claim, and a half-configured one would make the failure mode depend on which
 * env vars the machine happens to carry.
 */
jest.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: fakeClient(),
  getSupabaseAdmin: () => fakeClient(),
  default: fakeClient(),
}));

// Services some routes reach for. Each records a touch, so "nothing happened
// before the gate" covers more than raw table access.
jest.mock('@/lib/services/SystemConfigService', () => ({
  SystemConfigService: {
    getInstance: () => ({
      get: () => {
        mockTablesTouched.push('SystemConfigService.get');
        return Promise.resolve(null);
      },
      set: () => {
        mockTablesTouched.push('SystemConfigService.set');
        return Promise.resolve();
      },
    }),
  },
}));
jest.mock('@/lib/services/EmbeddingService', () => ({
  EmbeddingService: {
    getInstance: () => ({
      backfill: () => {
        mockTablesTouched.push('EmbeddingService.backfill');
        return Promise.resolve({ processed: 0 });
      },
    }),
  },
}));

// ADMIN_BOS_CLEANUP slice 7d: the queue drains behind `jobs-queues/drain` (six since
// issue reporting slice 1.3c added the issue report outbox).
// Factories only (SA W7D-6), never automock, so no real service module, and not
// the PDF chain behind the lead drain, is loaded. Each records a touch, so a
// drain that ran before the gate fails the strict denial assertions.
jest.mock('@/lib/services/PaymentReminderService', () => ({
  paymentReminderService: {
    processDueReminders: () => {
      mockTablesTouched.push('drain:payment_reminders');
      return Promise.resolve({ processed: 0, sent: 0, failed: 0 });
    },
  },
}));
jest.mock('@/lib/services/PaymentAutomationEngine', () => ({
  paymentAutomationEngine: {
    processScheduledExecutions: () => {
      mockTablesTouched.push('drain:payment_automations');
      return Promise.resolve();
    },
  },
}));
jest.mock('@/lib/services/DailyBriefingDispatchService', () => ({
  processDueBriefings: () => {
    mockTablesTouched.push('drain:daily_briefing_sends');
    return Promise.resolve({ enqueued: 0, sent: 0, skipped: 0, failed: 0 });
  },
}));
jest.mock('@/lib/services/LeadResponseDispatchService', () => ({
  dispatchLeadResponses: () => {
    mockTablesTouched.push('drain:lead_responses');
    return Promise.resolve({ reaped: 0, enqueued: 0, claimed: 0, sent: 0, skipped: 0 });
  },
}));
jest.mock('@/lib/services/InsightActionDispatchService', () => ({
  drainInsightActions: () => {
    mockTablesTouched.push('drain:insight_actions');
    return Promise.resolve({ reaped: 0, claimed: 0, sent: 0, skipped: 0, failed: 0 });
  },
}));
jest.mock('@/lib/business-os/issue-reports/issueReportOutboxDrain', () => ({
  drainIssueReportOutbox: () => {
    mockTablesTouched.push('drain:issue_report_outbox');
    return Promise.resolve({ reaped: 0, claimed: 0, sent: 0, retried: 0, failed: 0, deadLettered: 0, skipped: 0, leaseLost: 0, configured: 0, notConfigured: 0 });
  },
}));

// ───────────────────────────────────────────────────────────────────────────

import * as agentGenerationConfig from '../agent-generation-config/route';
import * as aisConfig from '../ais-config/route';
import * as aisWeights from '../ais-weights/route';
import * as aisWeightsCombined from '../ais-weights/combined/route';
import * as aisWeightsCreation from '../ais-weights/creation/route';
import * as backfillEmbeddings from '../backfill-embeddings/route';
import * as boostPacks from '../boost-packs/route';
import * as calculatorConfig from '../calculator-config/route';
import * as executionTiers from '../execution-tiers/route';
import * as helpbotConfig from '../helpbot-config/route';
import * as memoryConfig from '../memory-config/route';
import * as memoryConsolidation from '../memory-consolidation/route';
import * as messagesById from '../messages/[id]/route';
import * as migrateLabels from '../migrate-labels/route';
import * as onboardingConfig from '../onboarding-config/route';
import * as orchestrationConfig from '../orchestration-config/route';
import * as rewardConfig from '../reward-config/route';
import * as storageTiers from '../storage-tiers/route';
import * as systemLimits from '../system-limits/route';
import * as uiConfig from '../ui-config/route';
import * as userEmails from '../user-emails/route';

// ── Slices 2 + 3 (2026-09-21) — the reads ─────────────────────────────────
import * as adminUsersList from '../users/route';
import * as userStats from '../users/[id]/stats/route';
import * as onboardingUsers from '../onboarding-users/route';
import * as tokenUsage from '../token-usage/route';
import * as tokenUsageDrill from '../token-usage/drill-down/route';
import * as tokenUsageStats from '../token-usage/stats/route';
import * as dashboard from '../dashboard/route';
import * as executionStats from '../execution-stats/route';
import * as storageStats from '../storage-stats/route';
import * as adminMessages from '../messages/route';

// ── Admin Archiving slice 2b (2026-09-26) — gated from birth ─────────────────
import * as archivingRuns from '../archiving/runs/route';

// ── ADMIN_BOS_CLEANUP slice 1 (2026-10-02) — gated from birth ───────────────
import * as adminsList from '../admins/route';

// ── ADMIN_BOS_CLEANUP slice 7d (2026-10-04) — gated from birth ──────────────
import * as jobsQueuesDrain from '../jobs-queues/drain/route';

// ── ADMIN_BOS_CLEANUP slice 7b (2026-10-04) — gated from birth ──────────────
import * as jobsQueuesItemAction from '../jobs-queues/items/action/route';
// Admin delete AD-1b: the read-only deletion preview (a POST, gated from birth).
import * as userDeletionPreview from '../users/[id]/deletion/preview/route';
// Admin delete AD-2a: the deletion commit (DESTRUCTIVE once active; gated from birth).
import * as userDeletionCommit from '../users/[id]/deletion/commit/route';
// Test-account cleanup OX-1r (2026-10-07): probe, check, delete (DESTRUCTIVE; gated from birth).
import * as testAccountCleanupCheck from '../test-account-cleanup/check/route';
import * as testAccountCleanupDelete from '../test-account-cleanup/delete/route';
// Credits boost slice 4b.2 (2026-10-09): run the boost reconcile pass now (gated from birth).
import * as boostReconcile from '../business-os/credits/boost/reconcile/route';
// Plan payments P-8b.3c (2026-10-29): run the plan reconcile pass now (gated from birth).
import * as planReconcile from '../business-os/billing/reconcile/route';
// Export MX-5 (2026-11-04): "Send export to owner", GET and POST (gated from birth).
import * as userExportSends from '../users/[id]/export-sends/route';
import * as issueReportStatus from '../issue-reports/[reference]/status/route';
import * as issueReportScreenshot from '../issue-reports/[reference]/screenshot/route';

const ADMIN = { id: '11111111-1111-4111-8111-111111111111', email: 'ops@example.com' };
const CUSTOMER = { id: '22222222-2222-4222-8222-222222222222', email: 'customer@example.com' };
const MSG_CTX = { params: { id: '99999999-9999-4999-8999-999999999999' } };
const TARGET_USER = '99999999-9999-4999-8999-999999999999';

const req = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  });

/**
 * Every handler slice 1 gates. The full list is the point — a route missing
 * from here is a route nobody proved.
 */
const CASES: Array<{ name: string; call: () => Promise<Response> }> = [
  // ── D1 — platform configuration writes (16 files) ────────────────────────
  { name: 'PUT /api/admin/agent-generation-config', call: () => agentGenerationConfig.PUT(req('/api/admin/agent-generation-config', 'PUT', { config: {} })) },
  { name: 'POST /api/admin/ais-config', call: () => aisConfig.POST(req('/api/admin/ais-config', 'POST', { action: 'x' })) },
  { name: 'PUT /api/admin/ais-weights', call: () => aisWeights.PUT(req('/api/admin/ais-weights', 'PUT', { weights: {} })) },
  { name: 'PUT /api/admin/ais-weights/combined', call: () => aisWeightsCombined.PUT(req('/api/admin/ais-weights/combined', 'PUT', { weights: {} })) },
  { name: 'PUT /api/admin/ais-weights/creation', call: () => aisWeightsCreation.PUT(req('/api/admin/ais-weights/creation', 'PUT', { weights: {} })) },
  { name: 'POST /api/admin/boost-packs', call: () => boostPacks.POST(req('/api/admin/boost-packs', 'POST', {})) },
  { name: 'PUT /api/admin/boost-packs', call: () => boostPacks.PUT(req('/api/admin/boost-packs', 'PUT', {})) },
  { name: 'DELETE /api/admin/boost-packs', call: () => boostPacks.DELETE(req('/api/admin/boost-packs?id=1', 'DELETE')) },
  { name: 'PUT /api/admin/calculator-config', call: () => calculatorConfig.PUT(req('/api/admin/calculator-config', 'PUT', { updates: {} })) },
  { name: 'POST /api/admin/execution-tiers', call: () => executionTiers.POST(req('/api/admin/execution-tiers', 'POST', {})) },
  { name: 'PUT /api/admin/execution-tiers', call: () => executionTiers.PUT(req('/api/admin/execution-tiers', 'PUT', {})) },
  { name: 'DELETE /api/admin/execution-tiers', call: () => executionTiers.DELETE(req('/api/admin/execution-tiers?configKey=k', 'DELETE')) },
  { name: 'PUT /api/admin/helpbot-config', call: () => helpbotConfig.PUT(req('/api/admin/helpbot-config', 'PUT', { config: {} })) },
  { name: 'PUT /api/admin/memory-config', call: () => memoryConfig.PUT(req('/api/admin/memory-config', 'PUT', { config: {} })) },
  { name: 'PUT /api/admin/onboarding-config', call: () => onboardingConfig.PUT(req('/api/admin/onboarding-config', 'PUT', { config: {} })) },
  { name: 'PUT /api/admin/orchestration-config', call: () => orchestrationConfig.PUT(req('/api/admin/orchestration-config', 'PUT', { config: {} })) },
  { name: 'POST /api/admin/reward-config', call: () => rewardConfig.POST(req('/api/admin/reward-config', 'POST', { action: 'x' })) },
  { name: 'POST /api/admin/storage-tiers', call: () => storageTiers.POST(req('/api/admin/storage-tiers', 'POST', {})) },
  { name: 'PUT /api/admin/storage-tiers', call: () => storageTiers.PUT(req('/api/admin/storage-tiers', 'PUT', {})) },
  { name: 'DELETE /api/admin/storage-tiers', call: () => storageTiers.DELETE(req('/api/admin/storage-tiers?configKey=k', 'DELETE')) },
  { name: 'PUT /api/admin/system-limits', call: () => systemLimits.PUT(req('/api/admin/system-limits', 'PUT', { limits: {} })) },
  { name: 'POST /api/admin/ui-config', call: () => uiConfig.POST(req('/api/admin/ui-config', 'POST', { action: 'x', data: {} })) },

  // ── D2 — destructive / operational actions (4 files) ─────────────────────
  // Highest urgency: irreversible or expensive. (The messages `replay` route
  // was deleted on 2026-11-27, contact inbox standard D-4.)
  { name: 'POST /api/admin/backfill-embeddings', call: () => backfillEmbeddings.POST(req('/api/admin/backfill-embeddings', 'POST', { target: 'both' })) },
  { name: 'POST /api/admin/memory-consolidation', call: () => memoryConsolidation.POST(req('/api/admin/memory-consolidation', 'POST', {})) },
  { name: 'PATCH /api/admin/messages/[id]', call: () => messagesById.PATCH(req('/api/admin/messages/x', 'PATCH', { status: 'read' }), MSG_CTX) },
  { name: 'DELETE /api/admin/messages/[id]', call: () => messagesById.DELETE(req('/api/admin/messages/x', 'DELETE'), MSG_CTX) },
  { name: 'POST /api/admin/migrate-labels', call: () => migrateLabels.POST(req('/api/admin/migrate-labels', 'POST')) },

  // ── Category C — the write hidden behind a GET (finding N-1) ─────────────
  // Its two cases (the admin-users settings GET that upserted the caller as
  // `super_admin`, and its POST) left with the route itself: deleted by
  // ADMIN_BOS_CLEANUP slice 1 (2026-10-02), folding in admin-authz slice 7.

  // ── Gated ahead of slice 2, on its own branch ────────────────────────────
  // `user-emails` is a READ shaped as a POST, so it was sorted into the read
  // slice — and slice 2 is parked. Until its gate, an ANONYMOUS caller could
  // POST a list of user ids and receive their EMAIL ADDRESSES, read with the
  // service role. It is a gated handler now, so it is proven here like any
  // other: four denial cases, each asserting nothing was touched.
  { name: 'POST /api/admin/user-emails', call: () => userEmails.POST(req('/api/admin/user-emails', 'POST', { userIds: ['11111111-1111-4111-8111-111111111111'] })) },

  // ── SLICE 2 (2026-09-21) — cross-tenant reads ───────────────────────────
  // The sensitive set. Until these gates, an ANONYMOUS caller could read every
  // platform user, any named user's usage, per-user LLM spend, platform-wide
  // operating metrics and the message log. The "touched nothing" assertion
  // matters more here than on the writes: the whole harm IS the query running.
  { name: 'GET /api/admin/users', call: () => adminUsersList.GET(req('/api/admin/users?page=1', 'GET')) },
  { name: 'HEAD /api/admin/users', call: () => adminUsersList.HEAD() },
  { name: 'GET /api/admin/users/[id]/stats', call: () => userStats.GET(req(`/api/admin/users/${TARGET_USER}/stats`, 'GET'), { params: Promise.resolve({ id: TARGET_USER }) }) },
  { name: 'GET /api/admin/onboarding-users', call: () => onboardingUsers.GET(req('/api/admin/onboarding-users?filter=all', 'GET')) },
  { name: 'GET /api/admin/token-usage', call: () => tokenUsage.GET(req('/api/admin/token-usage', 'GET')) },
  { name: 'HEAD /api/admin/token-usage', call: () => tokenUsage.HEAD() },
  { name: 'GET /api/admin/token-usage/drill-down', call: () => tokenUsageDrill.GET(req('/api/admin/token-usage/drill-down?period=30d', 'GET')) },
  { name: 'GET /api/admin/token-usage/stats', call: () => tokenUsageStats.GET(req('/api/admin/token-usage/stats', 'GET')) },
  { name: 'GET /api/admin/dashboard', call: () => dashboard.GET(req('/api/admin/dashboard?period=7d', 'GET')) },
  { name: 'HEAD /api/admin/dashboard', call: () => dashboard.HEAD() },
  { name: 'GET /api/admin/execution-stats', call: () => executionStats.GET() },
  { name: 'GET /api/admin/storage-stats', call: () => storageStats.GET() },
  { name: 'GET /api/admin/messages', call: () => adminMessages.GET(req('/api/admin/messages?page=1', 'GET')) },

  // ── SLICE 2 (2026-09-21) — internal-config reads ────────────────────────
  // Lower blast radius than the cross-tenant set — internal tuning, not
  // customer data — but anonymous all the same. Their write verbs were gated
  // in slice 1; this closes the read side of the SAME files.
  { name: 'GET /api/admin/agent-generation-config', call: () => agentGenerationConfig.GET() },
  { name: 'GET /api/admin/ais-config', call: () => aisConfig.GET() },
  { name: 'GET /api/admin/backfill-embeddings', call: () => backfillEmbeddings.GET() },
  { name: 'GET /api/admin/helpbot-config', call: () => helpbotConfig.GET() },
  { name: 'GET /api/admin/memory-config', call: () => memoryConfig.GET() },
  { name: 'GET /api/admin/memory-consolidation', call: () => memoryConsolidation.GET() },
  { name: 'GET /api/admin/onboarding-config', call: () => onboardingConfig.GET() },
  { name: 'GET /api/admin/orchestration-config', call: () => orchestrationConfig.GET() },
  { name: 'GET /api/admin/ui-config', call: () => uiConfig.GET(req('/api/admin/ui-config', 'GET')) },

  // ── SLICE 3 (2026-09-21) — catalogue reads ──────────────────────────────
  // `reward-config` GET is the one that had LIVE CUSTOMER CALLERS. Its gate
  // and the replacement projection (`GET /api/rewards/agent-sharing`) ship in
  // the same commit, so no customer screen is stranded. The other three were
  // confirmed to have only admin-page callers.
  { name: 'GET /api/admin/reward-config', call: () => rewardConfig.GET(req('/api/admin/reward-config', 'GET')) },
  { name: 'GET /api/admin/boost-packs', call: () => boostPacks.GET(req('/api/admin/boost-packs', 'GET')) },
  { name: 'GET /api/admin/execution-tiers', call: () => executionTiers.GET() },
  { name: 'GET /api/admin/storage-tiers', call: () => storageTiers.GET() },

  // ── Admin Archiving slice 2b (2026-09-26) ───────────────────────────────
  // Starts or continues a run that moves audit rows across every account.
  // Gated from birth; proven here like the rest. With runs switched off it
  // would touch nothing even for an admin, but the denial must come first.
  { name: 'POST /api/admin/archiving/runs', call: () => archivingRuns.POST(req('/api/admin/archiving/runs', 'POST', { action: 'start', source: 'audit_trail', retentionDays: 365 })) },

  // ── ADMIN_BOS_CLEANUP slice 1 (2026-10-02) ──────────────────────────────
  // The read-only list of who can open admin (the active `admin_users`
  // rows). Gated from birth; the list must never be
  // read before the gate answers.
  { name: 'GET /api/admin/admins', call: () => adminsList.GET(req('/api/admin/admins', 'GET')) },

  // ── ADMIN_BOS_CLEANUP slice 7d (2026-10-04) ─────────────────────────────
  // "Drain now": runs one Business OS queue's drain, which sends to real
  // recipients across every account. Gated from birth; the drain (each mocked
  // above with a recorded touch) and the write-ahead audit row must never
  // happen before the gate answers.
  { name: 'POST /api/admin/jobs-queues/drain', call: () => jobsQueuesDrain.POST(req('/api/admin/jobs-queues/drain', 'POST', { queue: 'insight_actions', reason: 'gate test' })) },

  // ── ADMIN_BOS_CLEANUP slice 7b (2026-10-04) ─────────────────────────────
  // "Cancel item": the first write to a live queue row (one compare-and-set
  // UPDATE through AdminQueueActionsRepository). Gated from birth; the item
  // read, the update and the audit row must never happen before the gate. The
  // body is well-formed (a uuid and a valid `expected`), so the admin case
  // reaches the handler and gets a 404 from the empty fake client, not a 400.
  {
    name: 'POST /api/admin/jobs-queues/items/action',
    call: () =>
      jobsQueuesItemAction.POST(
        req('/api/admin/jobs-queues/items/action', 'POST', {
          queue: 'insight_actions',
          itemId: '00000000-0000-4000-8000-000000000000',
          action: 'cancel',
          expected: { status: 'pending', attempts: 0 },
          reason: 'gate test',
        })
      ),
  },

  // ── Admin delete AD-1b (2026-10-04) ─────────────────────────────────────
  // read-only POST (body must be `{}`); listed for the gate oracle (SA D-6).
  // The identity read, the counts and the preview audit row must never happen
  // before the gate. The admin case reaches the handler and gets a 500 from the
  // fake client (no auth admin API), never a 401/403.
  {
    name: 'POST /api/admin/users/[id]/deletion/preview',
    call: () =>
      userDeletionPreview.POST(req('/api/admin/users/00000000-0000-4000-8000-000000000000/deletion/preview', 'POST', {}), {
        params: { id: '00000000-0000-4000-8000-000000000000' },
      }),
  },

  // ── Admin delete AD-2a (2026-10-06) ─────────────────────────────────────
  // The DESTRUCTIVE commit (inactive: off switch + held RPC). Nothing (the
  // token, the identity, the refusal facts, the blocked audit row) may happen
  // before the gate. The admin case reaches the handler and refuses 409
  // `admin_delete_disabled` (the off switch defaults off), never a 401/403.
  {
    name: 'POST /api/admin/users/[id]/deletion/commit',
    call: () =>
      userDeletionCommit.POST(
        req('/api/admin/users/00000000-0000-4000-8000-000000000000/deletion/commit', 'POST', {
          token: 'x.y',
          confirmText: 'Some Business',
        }),
        { params: { id: '00000000-0000-4000-8000-000000000000' } }
      ),
  },

  // ── Test-account cleanup OX-1r (2026-10-07) ─────────────────────────────
  // Removes a test account completely, login included, through one
  // secret-gated database function. Nothing (an rpc call, a storage removal,
  // an audit row) may happen before the gate: both are recorded touches of
  // the fake client. The secret is unset here, so the admin case reaches the
  // handler and answers 503 "not configured", never 401/403.
  { name: 'GET /api/admin/test-account-cleanup/check', call: () => testAccountCleanupCheck.GET(req('/api/admin/test-account-cleanup/check', 'GET')) },
  {
    name: 'POST /api/admin/test-account-cleanup/check',
    call: () => testAccountCleanupCheck.POST(req('/api/admin/test-account-cleanup/check', 'POST', { email: 'a+test@example.net', tag: '+test' })),
  },
  {
    name: 'POST /api/admin/test-account-cleanup/delete',
    call: () =>
      testAccountCleanupDelete.POST(
        req('/api/admin/test-account-cleanup/delete', 'POST', { email: 'a+test@example.net', tag: '+test', confirmEmail: 'a+test@example.net' })
      ),
  },

  // ── Credits boost slice 4b.2 (2026-10-09) ───────────────────────────────
  // Runs the boost reconcile pass now: it may credit, expire or fail purchases
  // across every account. Nothing (the pass's list read, a Stripe read, the
  // write-ahead audit row) may happen before the gate. The admin case reaches
  // the handler; with no Stripe key here the pass reports it cannot read
  // Stripe and the route answers 200, never 401/403.
  { name: 'POST /api/admin/business-os/credits/boost/reconcile', call: () => boostReconcile.POST(req('/api/admin/business-os/credits/boost/reconcile', 'POST', {})) },

  // ── Plan payments P-8b.3c (2026-10-29) ──────────────────────────────────
  // Runs the plan reconcile pass now: it may replay plan payment events across
  // every account. Nothing (the run history read, a claim, a Stripe read, the
  // write-ahead audit row) may happen before the gate. The admin case reaches
  // the handler and answers 200, never 401/403.
  { name: 'POST /api/admin/business-os/billing/reconcile', call: () => planReconcile.POST(req('/api/admin/business-os/billing/reconcile', 'POST', {})) },

  // ── Export MX-5 (2026-11-04) ────────────────────────────────────────────
  // "Send export to owner": sends one owner their own module export, by email
  // to the owner's login address. Nothing (the path id, the body, the
  // throttle, the identity read, the start function, the audit row, the
  // email) may happen before the gate. The admin case reaches the handler: the
  // GET gets a 500 from the fake client (no auth admin API), the POST a 400
  // for the empty body, never a 401/403.
  {
    name: 'GET /api/admin/users/[id]/export-sends',
    call: () =>
      userExportSends.GET(req('/api/admin/users/00000000-0000-4000-8000-000000000000/export-sends', 'GET'), {
        params: { id: '00000000-0000-4000-8000-000000000000' },
      }),
  },
  {
    name: 'POST /api/admin/users/[id]/export-sends',
    call: () =>
      userExportSends.POST(req('/api/admin/users/00000000-0000-4000-8000-000000000000/export-sends', 'POST', {}), {
        params: { id: '00000000-0000-4000-8000-000000000000' },
      }),
  },
  // Issue reporting admin side (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
  // D-9, D-14; SA CR-3): the two writes on a customer's report, gated from birth.
  {
    name: 'POST /api/admin/issue-reports/[reference]/status',
    call: () =>
      issueReportStatus.POST(req('/api/admin/issue-reports/R-7K3M9Q2X/status', 'POST', {}), {
        params: { reference: 'R-7K3M9Q2X' },
      }),
  },
  {
    name: 'DELETE /api/admin/issue-reports/[reference]/screenshot',
    call: () =>
      issueReportScreenshot.DELETE(req('/api/admin/issue-reports/R-7K3M9Q2X/screenshot', 'DELETE'), {
        params: { reference: 'R-7K3M9Q2X' },
      }),
  },

];

beforeEach(() => {
  mockGetUser.mockReset();
  mockIsAdmin.mockReset();
  mockTablesTouched.length = 0;
  loggedArgs.length = 0;
});

describe('slice 1 — anonymous writes and destructive actions are refused', () => {
  it('covers every handler the slice gates', () => {
    // A route quietly dropped from this list is a route nobody proved. The
    // count is asserted so deleting a case is a visible, deliberate act.
    //
    // 30 from slice 1
    //  + 1  `user-emails#POST`, gated ahead of slice 2 on its own branch
    //  + 23 slice 2 (14 cross-tenant reads incl. 3 HEAD probes, 9 internal-config GETs)
    //  + 4  slice 3 catalogue GETs
    //  + 1  `archiving/runs#POST`, Admin Archiving slice 2b, gated from birth
    //  = 59
    //  - 3  deleted with admin-authz slice 7's routes (ADMIN_BOS_CLEANUP slice 1:
    //       the admin-users settings GET and POST, the platform-users GET)
    //  + 1  `admins#GET`, gated from birth
    //  = 57
    //  + 1  `jobs-queues/drain#POST` (ADMIN_BOS_CLEANUP slice 7d), gated from birth
    //  = 58
    //  + 1  `jobs-queues/items/action#POST` (ADMIN_BOS_CLEANUP slice 7b), gated from birth
    //  = 59
    //  + 1  `users/[id]/deletion/preview#POST` (admin delete AD-1b), gated from birth;
    //       a read-only POST (body must be `{}`)
    //  = 60
    //  + 1  `users/[id]/deletion/commit#POST` (admin delete AD-2a), gated from birth;
    //       destructive once active, shipped inactive (off switch + held RPC)
    //  = 61
    //  + 3  `test-account-cleanup/check#GET` (probe), `#POST` and
    //       `test-account-cleanup/delete#POST` (OX-1r), gated from birth
    //  = 64
    //  + 1  `business-os/credits/boost/reconcile#POST` (credits boost slice 4b.2), gated from birth
    //  = 65
    //  + 3  `users/[id]/data-exports#GET`, `#POST` and
    //       `users/[id]/data-exports/[jobId]/parts/[partNo]/download#POST` (data export DE-10a), gated from birth
    //  = 68
    //  + 1  `business-os/billing/reconcile#POST` (plan payments P-8b.3c), gated from birth
    //  = 69
    //  - 3  deleted with their routes (export MX-3.1, 2026-10-30): the admin
    //       data-exports GET, POST and the download POST (BQ-E6.1-1)
    //  = 66
    //  + 2  `users/[id]/export-sends#GET`, `#POST` (export MX-5), gated from birth
    //  = 68, which is every admin handler now on the canonical gate EXCEPT the
    // 3 category-A system-config routes (covered by their own suites) and the 6
    // correct-but-inline copies (slice 4, still parked; 7 until `audit-trail#GET` moved to `requireAdmin` on 2026-09-25).
    //  - 1  `messages/[id]/replay#POST`, deleted with its route (contact inbox standard D-4, 2026-11-27)
    //  = 67
    //  + 2  `issue-reports/[reference]/status#POST` and `issue-reports/[reference]/screenshot#DELETE`
    //       (issue reporting admin side), gated from birth
    //  = 69
    expect(CASES).toHaveLength(69);
  });

  describe.each(CASES)('$name', ({ call }) => {
    it('401 when signed out, and touches nothing', async () => {
      mockGetUser.mockResolvedValue(null);

      const res = await call();

      expect(res.status).toBe(401);
      expect(mockTablesTouched).toEqual([]);
      expect(mockIsAdmin).not.toHaveBeenCalled();
    });

    /*
     * What a 403 is allowed to touch, and why it is an exact list.
     *
     * Since 2026-10-01 `requireAdmin` RECORDS a refusal — one INSERT into
     * `audit_trail` — before answering 403, so "touches nothing" is no longer
     * literally true of the refused case. So this case asserts the exact list
     * `['audit_trail']` rather than filtering that table name out: one refusal
     * is exactly one `from('audit_trail')`, so equality pins the recording AND
     * keeps the original strictness in both directions — an extra touch of the
     * audit trail fails, and a missing refusal row fails too.
     *
     * Filtering would not be safe here, and not hypothetically: among the 59
     * cases `archiving/runs#POST` reaches `ArchiveRepository`, which reads
     * `audit_trail` platform-wide and cross-account (`ArchiveRepository.ts:51`,
     * `:106-141`). A filter would make "did this handler read the audit trail
     * before the gate?" unanswerable for exactly the handler where it is a live
     * question.
     *
     * The 401 and both fail-closed cases stay at strict `[]`, because an
     * anonymous caller has no identity to refuse and an admin check that could
     * not answer is not a probe (OQ-3). If a future change started writing on
     * either path, those three assertions catch it.
     */
    it('403 for a signed-in non-admin, and touches nothing but the audit trail', async () => {
      mockGetUser.mockResolvedValue(CUSTOMER);
      mockIsAdmin.mockResolvedValue(false);

      const res = await call();

      expect(res.status).toBe(403);
      // Exactly the refusal record, and nothing of the handler's own work.
      expect(mockTablesTouched).toEqual(['audit_trail']);
    });

    it('403 (not 500) when the admin check throws — fails closed', async () => {
      // A check that cannot answer is a "no". If this produced a 500, the
      // self-gating admin UI (AdminCalibrationTrigger) would stop hiding itself.
      mockGetUser.mockResolvedValue(CUSTOMER);
      mockIsAdmin.mockRejectedValue(new Error('admin_users unreachable'));

      const res = await call();

      expect(res.status).toBe(403);
      expect(mockTablesTouched).toEqual([]);
    });

    it('401 (not 500) when the auth lookup throws — fails closed', async () => {
      mockGetUser.mockRejectedValue(new Error('malformed cookie jar'));

      const res = await call();

      expect(res.status).toBe(401);
      expect(mockTablesTouched).toEqual([]);
    });

    it('lets a real admin through to the handler', async () => {
      // Proves the gate can PASS. Without this the denial assertions could all
      // be green because the route is broken rather than because it is gated.
      mockGetUser.mockResolvedValue(ADMIN);
      mockIsAdmin.mockResolvedValue(true);

      const res = await call();

      expect([401, 403]).not.toContain(res.status);
    });
  });

  describe('denials leak nothing (FR-6, NFR-Security)', () => {
    it('no response body and no log line carries an email address', async () => {
      mockGetUser.mockResolvedValue(CUSTOMER);
      mockIsAdmin.mockResolvedValue(false);

      for (const { call } of CASES) {
        loggedArgs.length = 0;
        const res = await call();
        const body = await res.text();

        // The denial must not echo who the caller is, nor who the admins are.
        expect(body).not.toContain(CUSTOMER.email);
        expect(body).not.toContain(ADMIN.email);
        expect(body.toLowerCase()).not.toContain('admin_users');

        const logged = JSON.stringify(loggedArgs);
        expect(logged).not.toContain(CUSTOMER.email);
        expect(logged).not.toContain('@');
      }
    });

    it('the denial body is the same shape for anonymous and non-admin callers', async () => {
      // Denial responses must reveal nothing about whether the resource exists
      // or who the admins are.
      const { call } = CASES[0];

      mockGetUser.mockResolvedValue(null);
      const anon = await (await call()).json();

      mockGetUser.mockResolvedValue(CUSTOMER);
      mockIsAdmin.mockResolvedValue(false);
      const nonAdmin = await (await call()).json();

      expect(Object.keys(anon).sort()).toEqual(Object.keys(nonAdmin).sort());
      expect(anon.success).toBe(false);
      expect(nonAdmin.success).toBe(false);
    });
  });
});
