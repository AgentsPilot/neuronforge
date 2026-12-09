/**
 * GET /api/admin/health-summary — the admin Health landing (admin
 * reorganisation slice 4).
 *
 * One screen of red / amber / grey tiles built ONLY from signals that already
 * exist: Business OS AI settings, audited AI failures, Business OS AI spend,
 * critical audit events, the entitlements mode, and (slice 5) the scheduled
 * jobs and queues, read through the SAME orchestrator and computation as
 * /admin/jobs-queues, so tiles 6 and 7 show the page's own numbers (A-8). A
 * tile is green only when the evaluator proves it clear (SA C-10R); the route
 * decides no colour.
 *
 * ── Shape ────────────────────────────────────────────────────────────────
 *   requireAdmin FIRST → strict Zod (the route takes no input) → every read in
 *   parallel, each under its own deadline → numbers → the pure evaluator.
 * A failed or late read makes ITS tile `unavailable`; it never makes a tile
 * green and never fails the page.
 *
 * ── Cross-account reads (why the service role is fine here) ───────────────
 * The spend and audit reads span every account on purpose: "how many AI actions
 * failed platform-wide" has no per-tenant answer. They go through admin-only
 * repository methods whose names say "AllAccounts", which only `app/api/admin/**`
 * may call (source guards), and this handler is gated before any of them runs.
 * The response carries counts, sums, area labels, the mode word and fixed
 * sentences: no email, no owner text, no audit `details`, no error text (C-7).
 *
 * ── Spend (F-1, OI-P1) ────────────────────────────────────────────────────
 * PostgREST aggregates are disabled on this project, so spend is a paged read of
 * three narrow columns with a ceiling, plus an exact count. A window the read
 * could not fully cover is shown as "at least $X" (C-1); it is never exact by
 * accident. `token_usage` has no index for a cross-account window yet, so each
 * page is a scan: the per-read timings logged below are how that is watched
 * (workplan §7).
 *
 * ── Double contact (learning loop Phase B slice B-3, B2-R3, OB-7) ─────────
 * Tile 8 reads `client_send_decisions` across every account: the last 7 days
 * plus the largest `hours` interval before them (the earlier half of a pair),
 * then, for once-per-entity jobs, the earlier messages of the entities seen
 * (chunked, never a range scan). Both reads error at their ceiling rather than
 * return a partial list; a ceiling makes the tile amber (C-18), any other
 * failure makes it unavailable, and neither touches another tile. Pairs are
 * keyed on (user_id, job_id, entity_id) inside `doubleContact.ts` (SA WR-5),
 * so two businesses sharing an entity id never pair. Counts only leave here.
 *
 * @see docs/workplans/ADMIN_MODULE_BOS_REORGANISATION_SLICE4_WORKPLAN.md
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { requireAdmin } from '@/lib/admin/requireAdminRoute';
import { createLogger } from '@/lib/logger';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { bosRowFilter } from '@/lib/business-os/llm/callCatalog';
import { buildAdminSettingsView } from '@/lib/business-os/llm/adminSettingsView';
import { getEntitlementModeSetting } from '@/lib/business-os/entitlements/mode';
import {
  adminTokenUsageAnalyticsRepository,
  ADMIN_HEALTH_READ_LIMITS,
} from '@/lib/repositories/AdminTokenUsageAnalyticsRepository';
import { auditTrailRepository } from '@/lib/repositories/AuditTrailRepository';
import { adminJobsQueuesRepository } from '@/lib/repositories/AdminJobsQueuesRepository';
import { areaOffSummary } from '@/app/admin/business-os-llm/areaState';
import { asRepoResult, underDeadline, type ReadTiming } from '@/lib/admin/readUnderDeadline';
import { readJobsQueues } from '@/lib/admin/jobs/readJobsQueues';
import { buildJobsQueuesView, jobsTileFacts, queuesTileFacts } from '@/lib/admin/jobs/buildJobsQueuesView';
import {
  buildHealthSummary,
  type CriticalFacts,
  type DoubleContactFacts,
  type EntitlementFacts,
  type FailureFacts,
  type HealthRead,
  type SettingsFacts,
  type SpendFacts,
} from '@/lib/admin/health/evaluateHealth';
import { computeHealthWindows, summariseSpend, type HealthWindows } from '@/lib/admin/health/windows';
import type { JobsTileFacts, QueuesTileFacts } from '@/lib/admin/jobs/jobsQueuesTypes';
import { clientSendDecisionRepository } from '@/lib/repositories/ClientSendDecisionRepository';
import { AdminReadCeilingError } from '@/lib/repositories/adminPagedRead';
import { JOB_IDS } from '@/lib/business-os/jobs/jobs';
import { measuredIntervalFor, type MeasuredInterval } from '@/lib/business-os/jobs/minInterval';
import { MEASURE_COUNTED_SINCE } from '@/lib/business-os/learning-loop/countedSince';
import {
  computeDoubleContact,
  maxIntervalHours,
  onceEntitiesFrom,
  type DecisionFacts,
} from '@/lib/business-os/learning-loop/doubleContact';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const logger = createLogger({ module: 'AdminHealthSummaryAPI' });
const ROUTE = '/api/admin/health-summary';

/**
 * The route takes no input. Strict, so no parameter can ever start to mean
 * something silently (F-9). The page refreshes with `cache: 'no-store'`, never
 * with a cache-busting parameter, or this would 400 it.
 */
const HealthSummaryQuerySchema = z.object({}).strict();

async function readSettings(timings: ReadTiming[]): Promise<HealthRead<SettingsFacts>> {
  const view = await underDeadline('settings', timings, () => asRepoResult(buildAdminSettingsView()));
  if (!view.ok) return view;

  // The reduction runs AFTER the read succeeded, so it has its own guard: a view
  // of an unexpected shape makes only the settings tile unavailable, never a 500
  // for the whole page (§5.1 per-read isolation; SA code review 1, QA B-1).
  try {
    const facts: SettingsFacts = { areasOff: 0, callsOff: 0, ignored: 0, adjusted: 0, offAreas: [], ignoredAreas: [] };
    for (const area of view.value.areas) {
      const { areaShowsOff, offCalls } = areaOffSummary(area);
      if (areaShowsOff) {
        facts.areasOff += 1;
        facts.offAreas.push(area.area);
      }
      facts.callsOff += offCalls;
      // Issue kinds other than `adjusted` mean the resolver IGNORED a stored
      // setting; `adjusted` means it was accepted and changed by a model rule.
      const issues = [...area.areaIssues, ...area.calls.flatMap((call) => call.issues)];
      const ignored = issues.filter((issue) => issue.kind !== 'adjusted').length;
      facts.ignored += ignored;
      facts.adjusted += issues.length - ignored;
      if (ignored > 0) facts.ignoredAreas.push(area.area);
    }
    return { ok: true, value: facts };
  } catch (error) {
    const timing = timings.find((t) => t.read === 'settings');
    if (timing) {
      timing.ok = false;
      timing.failure = error instanceof Error ? error.name : 'Unknown';
    }
    return { ok: false };
  }
}

const HOUR_MS = 3_600_000;

/** Did a read stop at its row ceiling (amber), rather than fail (unavailable)? */
function isCeiling(error: Error | undefined): boolean {
  return error instanceof AdminReadCeilingError || error?.name === 'AdminReadCeilingError';
}

/**
 * Tile 8: double contact across all businesses (Phase B slice B-3). Never
 * rejects. `{ ok: false }` = unavailable; `complete: false` = a read hit its
 * ceiling, so no count exists and the evaluator shows amber.
 */
async function readDoubleContact(
  windows: HealthWindows,
  timings: ReadTiming[],
  log: Pick<typeof logger, 'warn' | 'error'>
): Promise<HealthRead<DoubleContactFacts>> {
  const countedSince = MEASURE_COUNTED_SINCE.doubleContact;
  const atCeiling: HealthRead<DoubleContactFacts> = {
    ok: true,
    value: { complete: false, doubles7d: 0, doubles24h: 0, ownerRepeats7d: 0, prevented7d: 0, countedSince },
  };
  /*
   * SA CR-B3-1: before counted-since the tile can count nothing, so it reads
   * nothing. Complete zeros carrying the date are what the evaluator turns into
   * "Not measured yet"; reading anyway could hit a ceiling and show amber.
   */
  if (countedSince && Date.parse(`${countedSince}T00:00:00.000Z`) >= windows.end.getTime()) {
    return {
      ok: true,
      value: { complete: true, doubles7d: 0, doubles24h: 0, ownerRepeats7d: 0, prevented7d: 0, countedSince },
    };
  }
  try {
    /* The gate's own intervals, one number for the claim and the measure. */
    const intervals: Record<string, MeasuredInterval> = Object.fromEntries(
      await Promise.all(JOB_IDS.map(async (jobId) => [jobId, await measuredIntervalFor(jobId)] as const))
    );
    const since = windows.last7dStart;
    const readFrom = new Date(since.getTime() - maxIntervalHours(intervals) * HOUR_MS);

    const messages = await underDeadline('doubleContactMessages', timings, (signal) =>
      clientSendDecisionRepository.listAdminMessagesAllAccountsInWindow({ since: readFrom, until: windows.end }, { signal })
    );
    if (!messages.ok) {
      if (isCeiling(messages.error)) {
        log.warn({ read: 'doubleContactMessages' }, 'Health double contact: the read reached its ceiling; shown as not proven clear');
        return atCeiling;
      }
      return { ok: false };
    }

    /* Once-per-entity jobs: the history of the entities seen, before the main read (never a range scan). */
    const onceEntities = onceEntitiesFrom(messages.value, intervals, since.toISOString());
    const lookbacks = await Promise.all(
      [...onceEntities].map(([jobId, entityIds]) =>
        underDeadline(`doubleContactLookback:${jobId}`, timings, (signal) =>
          clientSendDecisionRepository.listAdminEarlierMessagesForEntities(null, jobId, entityIds, readFrom, { signal })
        )
      )
    );
    const failed = lookbacks.filter((read) => !read.ok);
    if (failed.some((read) => !read.ok && !isCeiling(read.error))) return { ok: false };
    if (failed.length > 0) {
      log.warn({ read: 'doubleContactLookback' }, 'Health double contact: a lookback reached its ceiling; shown as not proven clear');
      return atCeiling;
    }

    const rows: DecisionFacts[] = [
      ...messages.value,
      ...lookbacks.flatMap((read) => (read.ok ? read.value : [])),
    ];
    // Two buckets that do not overlap: a pair belongs to the bucket of its later message.
    const [earlier, last24h] = computeDoubleContact(
      rows,
      intervals,
      [
        { start: since.toISOString(), end: windows.last24hStart.toISOString() },
        { start: windows.last24hStart.toISOString(), end: windows.end.toISOString() },
      ],
      countedSince ? `${countedSince}T00:00:00.000Z` : null
    );
    return {
      ok: true,
      value: {
        complete: true,
        doubles7d: earlier.doubles + last24h.doubles,
        doubles24h: last24h.doubles,
        ownerRepeats7d: earlier.ownerRepeats + last24h.ownerRepeats,
        prevented7d: earlier.prevented + last24h.prevented,
        countedSince,
      },
    };
  } catch (error) {
    log.error({ err: error }, 'Health: double contact could not be computed');
    return { ok: false };
  }
}

export async function GET(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId, route: ROUTE });

  // FIRST statement. Nothing above it reads a body, the database, a queue or
  // sends anything; the gate owns the 401/403 split and fails closed.
  const gate = await requireAdmin(requestLogger);
  if (gate instanceof NextResponse) return gate;
  const adminId = gate.user.id;

  try {
    // After the gate, before any read: 401/403 always win over 400.
    const parsed = HealthSummaryQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
      requestLogger.warn({ adminUserId: adminId }, 'Rejected a health summary request with query parameters');
      return NextResponse.json(
        {
          success: false,
          error: 'This endpoint takes no parameters',
          details: process.env.NODE_ENV === 'development' ? parsed.error.issues[0]?.message : undefined,
        },
        { status: 400 }
      );
    }

    const started = Date.now();
    // The clock is read ONCE; every window and link derives from it (C-3).
    const windows: HealthWindows = computeHealthWindows(new Date());
    const end = windows.end.toISOString();
    const last24hStart = windows.last24hStart.toISOString();
    const last7dStart = windows.last7dStart.toISOString();
    const spendWindow = { start: windows.previous7dStart.toISOString(), end };
    const context = { correlationId, adminId };
    const bosFilter = { featureFilter: bosRowFilter() };
    const timings: ReadTiming[] = [];

    const auditCount = (
      read: string,
      filter: { action?: (typeof AUDIT_EVENTS)[keyof typeof AUDIT_EVENTS]; severity?: 'critical' },
      start: string
    ) =>
      underDeadline(read, timings, (signal) =>
        auditTrailRepository.countAdminEventsAllAccountsInWindow(context, filter, { start, end }, { signal })
      );

    // Tiles 6 and 7: the shared jobs & queues read, bound to this admin's context.
    const jobsQueuesRead = readJobsQueues(
      {
        summariseCronRunsAllJobs: (jobs, now, recent, opts) =>
          adminJobsQueuesRepository.summariseCronRunsAllJobs(context, jobs, now, recent, opts),
        readQueueFiguresAllAccounts: (queue, now, opts) =>
          adminJobsQueuesRepository.readQueueFiguresAllAccounts(context, queue, now, opts),
      },
      windows.end,
      timings
    );

    // Tile 8 runs beside the other reads; its failure is its own.
    const doubleContactRead = readDoubleContact(windows, timings, requestLogger);

    const [settings, failed24h, failed7d, completed24h, critical24h, critical7d, spendCount, spendRows] =
      await Promise.all([
        readSettings(timings),
        auditCount('failed24h', { action: AUDIT_EVENTS.BUSINESS_AI_ACTION_FAILED }, last24hStart),
        auditCount('failed7d', { action: AUDIT_EVENTS.BUSINESS_AI_ACTION_FAILED }, last7dStart),
        auditCount('completed24h', { action: AUDIT_EVENTS.BUSINESS_AI_ACTION_COMPLETED }, last24hStart),
        auditCount('critical24h', { severity: 'critical' }, last24hStart),
        auditCount('critical7d', { severity: 'critical' }, last7dStart),
        underDeadline('spendCount', timings, (signal) =>
          adminTokenUsageAnalyticsRepository.countAllAccountsInWindow(context, spendWindow, bosFilter, { signal })
        ),
        underDeadline('spendRows', timings, (signal) =>
          adminTokenUsageAnalyticsRepository.listCostPointsAllAccountsInWindow(context, spendWindow, bosFilter, {
            pageSize: ADMIN_HEALTH_READ_LIMITS.PAGE_SIZE,
            ceiling: ADMIN_HEALTH_READ_LIMITS.CEILING,
            signal,
          })
        ),
      ]);

    const failures: HealthRead<FailureFacts> =
      failed24h.ok && failed7d.ok && completed24h.ok
        ? { ok: true, value: { failed24h: failed24h.value, failed7d: failed7d.value, completed24h: completed24h.value } }
        : { ok: false };

    const critical: HealthRead<CriticalFacts> =
      critical24h.ok && critical7d.ok
        ? { ok: true, value: { last24h: critical24h.value, last7d: critical7d.value } }
        : { ok: false };

    // C-4: the page read failing → the tile is unavailable. Only the count
    // failing → the figures still follow C-1 (natural completion proves
    // exactness), with no "N calls" and no OI-P1 note.
    let spend: HealthRead<SpendFacts> = { ok: false };
    if (spendRows.ok) {
      const page = spendRows.value;
      const spendTiming = timings.find((t) => t.read === 'spendRows');
      if (spendTiming) {
        spendTiming.rows = page.rows.length;
        spendTiming.pages = page.pages;
      }
      spend = {
        ok: true,
        value: { sums: summariseSpend(page.rows, windows, page.completed), callsKnown: spendCount.ok },
      };
      if (spendCount.ok && page.completed && spendCount.value !== page.rows.length) {
        // Rows written between the two reads, or a paging anomaly. Logged, not shown.
        requestLogger.warn(
          { counted: spendCount.value, read: page.rows.length },
          'Health spend: exact count and rows read disagree'
        );
      }
    }

    // readJobsQueues never rejects (each group is isolated); the guard is belt and braces.
    let jobs: HealthRead<JobsTileFacts> = { ok: false };
    let queues: HealthRead<QueuesTileFacts> = { ok: false };
    try {
      const view = buildJobsQueuesView(await jobsQueuesRead, windows.end);
      jobs = { ok: true, value: jobsTileFacts(view) };
      queues = { ok: true, value: queuesTileFacts(view, windows.end) };
    } catch (error) {
      requestLogger.error({ err: error }, 'Health: jobs and queues could not be computed');
    }

    let entitlements: HealthRead<EntitlementFacts> = { ok: false };
    try {
      const setting = getEntitlementModeSetting();
      entitlements = { ok: true, value: { effective: setting.effective, refused: setting.refused } };
    } catch (error) {
      requestLogger.error({ err: error }, 'Health: entitlements mode could not be read');
    }

    const doubleContact = await doubleContactRead;

    const summary = buildHealthSummary(
      { windows, settings, failures, spend, critical, entitlements, jobs, queues, doubleContact },
      new Date(),
      {
        onRuleError: (report) =>
          requestLogger.error(
            { tile: report.tile, ruleId: report.ruleId, reason: report.reason },
            'Health rule list is invalid; the tile is shown as unavailable'
          ),
      }
    );

    // Counts and timings only: no row values, names or messages (C-7).
    requestLogger.info(
      {
        adminUserId: adminId,
        totalMs: Date.now() - started,
        reads: timings,
        statuses: summary.tiles.map((tile) => ({ tile: tile.id, status: tile.status, rule: tile.matchedRuleId })),
      },
      'Health summary served'
    );

    return NextResponse.json({ success: true, data: summary });
  } catch (error) {
    requestLogger.error({ err: error, adminUserId: adminId }, 'Health summary failed');
    return NextResponse.json(
      {
        success: false,
        error: 'Could not build the health summary',
        details:
          process.env.NODE_ENV === 'development'
            ? error instanceof Error
              ? error.message
              : String(error)
            : undefined,
      },
      { status: 500 }
    );
  }
}
