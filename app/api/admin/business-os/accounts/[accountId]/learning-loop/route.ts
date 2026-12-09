/**
 * The six learning-loop measures of ONE business, per week, for the admin
 * Businesses drawer (learning loop Phase B, slice B-1).
 *
 *   GET /api/admin/business-os/accounts/<uuid>/learning-loop?weeks=<1..12>
 *   GET /api/admin/business-os/accounts/<uuid>/learning-loop?from=<YYYY-MM-DD>
 *
 * Exactly one of `weeks` / `from`; neither means `weeks=12` (B2-R2, B2-R5).
 *
 * ADMIN ONLY, and a deliberate CROSS-ACCOUNT READ of one admin-selected
 * account (B2-R10). Read-only (B2-R11): every repository call is a read, and
 * nothing is written outside logging. Counts and static ids only: no money is
 * read or summed (B2-R12), and no client name, email, message text or
 * owner-written text is read or returned (B2-R13). Labels are recommendation
 * types, job ids and reason codes; never `insights.title`.
 *
 * Order, and nothing before it (the summary route's): requireAdmin (401/403)
 * → 400 (Zod: `invalid_account_id`, `invalid_range`) → 409 platform account
 * (pure, no read) → tenancy (`isBusinessOsTenant`: 500 / 404) → the reads, in
 * parallel. One failed read becomes `{ status: 'error' }` for the measures that
 * need it, never a failed request.
 *
 * The figures are computed by the pure `lib/business-os/learning-loop/`
 * modules, which read every reaction through the one shared interpretation
 * (`insight/learn/reactionMeaning.ts`, SA SB-4).
 *
 * @module app/api/admin/business-os/accounts/[accountId]/learning-loop
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/admin/requireAdminRoute';
import { createLogger } from '@/lib/logger';
import { isPlatformAccount } from '@/lib/business-os/llm/callCatalog';
import { isBusinessOsTenant } from '@/lib/business-os/entitlements/adminOps';
import { JOB_IDS } from '@/lib/business-os/jobs/jobs';
import { HOLD_DAYS } from '@/lib/business-os/jobs/holdChecks';
import { measuredIntervalFor, type MeasuredInterval } from '@/lib/business-os/jobs/minInterval';
import { EMAIL_ENQUIRY_TAG } from '@/lib/business-os/leads/emailEnquiry';
import type { ArchiveSourceKey } from '@/lib/archiving/config';
import { DEFAULT_WEEKS, MAX_WEEKS, parseUtcDate, resolveWeeks, utcDate } from '@/lib/business-os/learning-loop/weekRange';
import { MEASURE_COUNTED_SINCE } from '@/lib/business-os/learning-loop/countedSince';
import { maxIntervalHours, onceEntitiesFrom } from '@/lib/business-os/learning-loop/doubleContact';
import {
  ENQUIRY_ACTIVITY,
  computeWeeklyMeasures,
  type LeadAlertInputs,
  type MeasureDecisionRow,
} from '@/lib/business-os/learning-loop/weeklyMeasures';
import { businessOsAccountPlanRepository } from '@/lib/repositories/BusinessOsAccountPlanRepository';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { onboardingConversationRepository } from '@/lib/repositories/OnboardingConversationRepository';
import { ownerReactionRepository } from '@/lib/repositories/OwnerReactionRepository';
import { clientSendDecisionRepository } from '@/lib/repositories/ClientSendDecisionRepository';
import { crmActivityRepository } from '@/lib/repositories/CRMActivityRepository';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import { auditTrailRepository } from '@/lib/repositories/AuditTrailRepository';
import { archiveRepository } from '@/lib/repositories/ArchiveRepository';
import type { AgentRepositoryResult } from '@/lib/repositories/types';

const logger = createLogger({ module: 'AdminBosLearningLoopAPI' });

// Node: Pino and the repositories are Node-only. An admin- and
// cookie-dependent GET must never be cached.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HOUR_MS = 3_600_000;
const HOURS_PER_DAY = 24;

/**
 * The audit archive source, named explicitly and typed against the archiving
 * config's keys (SA CR-B1-3): a position in `ARCHIVE_SOURCES` would silently
 * point at another table if a source were added ahead of it. Admin API files
 * are outside `ownerAuditReads.guard`'s scope, so spelling it here is allowed.
 */
const AUDIT_ARCHIVE_SOURCE: ArchiveSourceKey = 'audit_trail';

const accountIdSchema = z.string().uuid();

/** The query: at most one of the two, each strictly shaped. Unknown keys are refused. */
const querySchema = z
  .object({
    weeks: z.coerce.number().int().min(1).max(MAX_WEEKS).optional(),
    from: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine(value => parseUtcDate(value) !== null, 'not a real date')
      .optional(),
  })
  .strict()
  .refine(query => query.weeks === undefined || query.from === undefined, 'weeks and from are exclusive');

/** A read that may throw is turned into the repository's `{ data, error }` shape. */
async function settle<T>(read: () => Promise<AgentRepositoryResult<T>>): Promise<AgentRepositoryResult<T>> {
  try {
    return await read();
  } catch (error) {
    return { data: null, error: error instanceof Error ? error : new Error(String(error)) };
  }
}

export async function GET(request: NextRequest, context: { params: { accountId: string } }) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const baseLogger = logger.child({ correlationId });

  // Admin gate. Nothing above this line may touch a request body,
  // the database, a job queue, or an outbound message.
  const gate = await requireAdmin(baseLogger);
  if (gate instanceof NextResponse) return gate;

  const requestLogger = baseLogger.child({ adminId: gate.user.id });

  try {
    const parsedId = accountIdSchema.safeParse(context.params.accountId);
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: 'invalid_account_id' }, { status: 400 });
    }
    const accountId = parsedId.data;

    const params = request.nextUrl.searchParams;
    const keys = [...params.keys()];
    /* A repeated key is ambiguous (which one wins?), so it is refused, not guessed. */
    const repeated = keys.length !== new Set(keys).size;
    const parsedQuery = querySchema.safeParse(Object.fromEntries(params.entries()));
    const now = new Date();
    if (repeated || !parsedQuery.success || (parsedQuery.data.from !== undefined && parsedQuery.data.from > utcDate(now))) {
      return NextResponse.json({ success: false, error: 'invalid_range' }, { status: 400 });
    }
    const query = parsedQuery.data;

    // Pure check first: a platform account's rows are the platform's, not one business's.
    if (isPlatformAccount(accountId)) {
      return NextResponse.json({ success: false, error: 'platform_account' }, { status: 409 });
    }

    const isTenant = await isBusinessOsTenant({
      accountId,
      profileRepository: businessProfileRepository,
      onboardingRepository: onboardingConversationRepository,
      planRepository: businessOsAccountPlanRepository,
    });
    if (isTenant === null) {
      return NextResponse.json({ success: false, error: 'tenant_check_failed' }, { status: 500 });
    }
    if (!isTenant) {
      return NextResponse.json({ success: false, error: 'not_a_business_os_account' }, { status: 404 });
    }

    const range = query.from !== undefined ? ({ from: query.from } as const) : ({ weeks: query.weeks ?? DEFAULT_WEEKS } as const);
    const resolved = resolveWeeks(range, now);
    const buckets = resolved.thisWeekSoFar ? [...resolved.weeks, resolved.thisWeekSoFar] : resolved.weeks;
    const since = new Date(resolved.since);
    const until = new Date(resolved.until);

    /* The gate's own intervals, one number for the claim and the measure. */
    const intervals: Record<string, MeasuredInterval> = Object.fromEntries(
      await Promise.all(JOB_IDS.map(async jobId => [jobId, await measuredIntervalFor(jobId)] as const))
    );
    /*
     * One decisions read serves measures 4 and 5. It starts early enough for
     * the earlier half of a pair (the largest `hours` interval) and for a hold
     * resolved inside the range but created before it (a hold lives HOLD_DAYS).
     */
    const lookbackHours = Math.max(maxIntervalHours(intervals), HOLD_DAYS * HOURS_PER_DAY);
    const decisionsSince = new Date(since.getTime() - lookbackHours * HOUR_MS);

    const [reactions, decisions, activities, notSent, cutoff] = await Promise.all([
      settle(() => ownerReactionRepository.listAdminReactionsForAccount(accountId, { since, until })),
      settle(() => clientSendDecisionRepository.listAdminDecisionsForAccount(accountId, { since: decisionsSince, until })),
      settle(() => crmActivityRepository.listAdminEnquiryActivitiesForAccount(accountId, { since, until })),
      settle(() => auditTrailRepository.listAdminLeadAlertNotSentForAccount(accountId, { since, until })),
      settle(() => archiveRepository.getLatestCutoff(AUDIT_ARCHIVE_SOURCE)),
    ]);

    /* Once-per-entity jobs: the entities' history before the decisions read (never a range scan). */
    let lookback: MeasureDecisionRow[] | null = null;
    if (decisions.data && !decisions.error) {
      const onceEntities = onceEntitiesFrom(decisions.data, intervals, since.toISOString());
      const lookbacks = await Promise.all(
        [...onceEntities].map(([jobId, entityIds]) =>
          settle(() => clientSendDecisionRepository.listAdminEarlierMessagesForEntities(accountId, jobId, entityIds, decisionsSince))
        )
      );
      lookback = lookbacks.some(result => result.error || !result.data)
        ? null
        : lookbacks.flatMap(result => result.data ?? []);
    }

    /* Measure 6 needs the tag of the contacts that filed an enquiry. */
    let leadAlert: LeadAlertInputs | null = null;
    const leadReadsOk = activities.data && !activities.error && notSent.data && !notSent.error && !cutoff.error;
    if (leadReadsOk && activities.data && notSent.data) {
      const enquiryContacts = activities.data.filter(row => row.activity_type === ENQUIRY_ACTIVITY).map(row => row.contact_id);
      const tagged =
        enquiryContacts.length === 0
          ? { data: [] as string[], error: null }
          : await settle(() => crmContactRepository.listAdminContactIdsWithTag(accountId, EMAIL_ENQUIRY_TAG, enquiryContacts));
      if (tagged.data && !tagged.error) {
        leadAlert = {
          activities: activities.data,
          taggedContactIds: tagged.data,
          notSent: notSent.data,
          archiveCutoff: cutoff.data ?? null,
        };
      }
    }

    const figures = computeWeeklyMeasures({
      buckets,
      reactions: reactions.error ? null : reactions.data,
      decisions: decisions.error ? null : decisions.data,
      lookback,
      intervals,
      leadAlert,
    });

    const weekFigures = resolved.weeks.map((week, index) => ({ ...week, measures: figures[index] }));
    const thisWeekSoFar = resolved.thisWeekSoFar
      ? { ...resolved.thisWeekSoFar, measures: figures[figures.length - 1] }
      : null;

    /* Per measure: could its sources be read, and from when do they count (B2-R8). */
    const sourceStatus = (ok: boolean) => (ok ? ('ok' as const) : ('error' as const));
    const reactionsOk = !reactions.error && Boolean(reactions.data);
    const decisionsOk = !decisions.error && Boolean(decisions.data);
    const measures = {
      cleanApproval: { status: sourceStatus(reactionsOk), countedSince: MEASURE_COUNTED_SINCE.cleanApproval },
      editRate: { status: sourceStatus(reactionsOk), countedSince: MEASURE_COUNTED_SINCE.editRate },
      dismissals: { status: sourceStatus(reactionsOk), countedSince: MEASURE_COUNTED_SINCE.dismissals },
      holdPrecision: { status: sourceStatus(decisionsOk), countedSince: MEASURE_COUNTED_SINCE.holdPrecision },
      doubleContact: { status: sourceStatus(decisionsOk && lookback !== null), countedSince: MEASURE_COUNTED_SINCE.doubleContact },
      leadAlertReach: {
        status: sourceStatus(leadAlert !== null),
        countedSince: MEASURE_COUNTED_SINCE.leadAlertReach,
        archiveCutoff: leadAlert?.archiveCutoff ?? null,
      },
      itemsShown: { status: sourceStatus(reactionsOk), countedSince: MEASURE_COUNTED_SINCE.itemsShown },
    };

    // Never the business name: a cross-account read is logged by id and counts.
    requestLogger.info(
      {
        accountId,
        mode: resolved.mode,
        weeks: resolved.weeks.length,
        reactionRows: reactions.data?.length ?? null,
        decisionRows: decisions.data?.length ?? null,
        lookbackRows: lookback?.length ?? null,
        activityRows: activities.data?.length ?? null,
        notSentRows: notSent.data?.length ?? null,
        failed: Object.entries(measures)
          .filter(([, measure]) => measure.status === 'error')
          .map(([name]) => name),
      },
      'Admin read the learning loop measures of a Business OS account'
    );

    return NextResponse.json({
      success: true,
      data: {
        accountId,
        range: { mode: resolved.mode, ...range, since: resolved.since, until: resolved.until },
        weeks: weekFigures,
        thisWeekSoFar,
        /* Counted-since dates live once, per measure in `measures` (SA review point 9). */
        measures,
      },
    });
  } catch (error) {
    requestLogger.error({ err: error }, 'Learning loop measures failed');
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
        details: process.env.NODE_ENV === 'development' && error instanceof Error ? error.message : undefined,
      },
      { status: 500 }
    );
  }
}
