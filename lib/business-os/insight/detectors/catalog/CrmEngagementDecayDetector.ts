/**
 * CRM Engagement Decay Detector
 *
 * Detects active clients going quiet (no activity in 30+ days).
 * Signals potential churn risk requiring re-engagement.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import { detectorRows } from '../detectorQuery';
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ module: 'CrmEngagementDecayDetector' });

export class CrmEngagementDecayDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'crm_engagement_decay',
    name: 'Client Engagement Decay',
    category: 'retention',
    description: 'Detects active clients with no activity in 30+ days',

    watchedMetrics: ['retention.clients_at_risk'],
    documentsEventTypes: ['client.at_risk', 'client.churned'],

    baselineWindow: 'month',
    thresholdType: 'absolute',
    threshold: 30, // 30 days no activity
    direction: 'above',
    minSamples: 1,

    severityFn: (decayingCount: number, avgDaysSilent: number): InsightSeverity => {
      if (decayingCount >= 10 || avgDaysSilent >= 60) return 'critical';
      if (decayingCount >= 5 || avgDaysSilent >= 45) return 'high';
      if (decayingCount >= 2 || avgDaysSilent >= 30) return 'medium';
      return 'low';
    },

    pairedProcessId: 'send_followup_nudge',
    eligibleForAutomation: true,
    cooldownHours: 168, // 1 week
  };

  constructor(supabase: SupabaseClient) {
    super(supabase);
  }

  async evaluate(userId: string): Promise<DetectionResult | null> {
    // Check cooldown
    if (await this.isOnCooldown(userId)) {
      this.logDetection(userId, null);
      return null;
    }

    const daysThreshold = 30;
    const silentDate = new Date();
    silentDate.setDate(silentDate.getDate() - daysThreshold);

    /*
     * WHO COUNTS AS A CLIENT IS THE OWNER'S OWN ANSWER.
     *
     * `{ $semantic: 'client' }` resolves through
     * `contacts.stage.enumSource.semanticColumn = 'stage_type'` into THIS
     * business's client-type stage keys. The hardcoded alternative is how
     * `crm_cold_leads` came to catch one of the eight stage keys in live use.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * WHY NOT `buildClientStageFilter`, WHICH IS WHAT THIS CALLED
     *
     * It resolves the same keys by the same column, then falls back to a list
     * of likely-looking names for an account whose stages carry no
     * `stage_type`. Measured 2026-12-04: of the 8 accounts with any pipeline
     * stages, 8 have `stage_type` populated and 8 have a client-type stage, and
     * NONE has a null one. The fallback fires only for an account with no
     * stages at all, where it returns `['client']` -- and the one such account
     * holds its contacts in `customer` and `lead`, so it matched nothing. That
     * branch has never changed an answer here.
     *
     * It also could not survive the move. The compiler validates a stage value
     * against the owner's configured keys, so passing `['client']` to an
     * account that has no such stage is a REFUSED query rather than an empty
     * one: the first dry run after this migration threw exactly there.
     * `{ $semantic: 'client' }` resolves to nothing for that account and the
     * detector stays silent, which is the answer it gave before, and the
     * compiler's own documented position -- "a business with no 'past client'
     * stage genuinely has no past clients".
     * ─────────────────────────────────────────────────────────────────────────
     */
    const clients = await detectorRows<{
      id: string;
      first_name: string | null;
      last_name: string | null;
      email: string | null;
      created_at: string | null;
    }>(userId, {
      entity: 'contacts',
      where: [{ field: 'stage', op: 'in', value: [{ $semantic: 'client' }] }],
      select: ['id', 'first_name', 'last_name', 'email', 'created_at'],
    });

    if (clients.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Get recent activities for all clients
    const clientIds = clients.map((c) => c.id);
    const activities = await detectorRows<{
      contact_id: string | null;
      activity_date: string | null;
    }>(userId, {
      entity: 'activities',
      where: [
        { field: 'contact_id', op: 'in', value: clientIds },
        { field: 'activity_date', op: 'gte', value: silentDate.toISOString() },
      ],
      select: ['contact_id', 'activity_date'],
    });

    // Also check for recent bookings
    const bookings = await detectorRows<{
      contact_id: string | null;
      start_time: string | null;
    }>(userId, {
      entity: 'bookings',
      where: [{ field: 'start_time', op: 'gte', value: silentDate.toISOString() }],
      select: ['contact_id', 'start_time'],
    });

    /*
     * Build set of active clients.
     *
     * Bookings used to be matched to contacts by comparing lowercased email
     * text, because a booking carried its own copy of the client's address.
     * That column is gone — crm_contacts is the single source of truth and the
     * booking holds `contact_id` — so both halves are now the same kind of key
     * and a client with no email on file can still be matched.
     */
    const activeClientIds = new Set(activities.map((a) => a.contact_id));
    const clientsWithRecentBookings = new Set(bookings.map((b) => b.contact_id));

    // Find silent clients (no activity AND no bookings)
    const silentClients = clients.filter((client) => {
      if (activeClientIds.has(client.id)) return false;
      if (clientsWithRecentBookings.has(client.id)) return false;
      /*
       * A client with no `created_at` is not counted as thirty days old.
       *
       * The row type was untyped before this read went through the catalog, so
       * `new Date(null)` compiled -- and that is the EPOCH, not an invalid
       * date, so an undated contact would have read as a relationship opened in
       * 1970 and been reported as silent. Exactly the bug this detector already
       * carries a long note about, one field along.
       */
      if (!client.created_at) return false;
      const clientSince = new Date(client.created_at);
      if (Number.isNaN(clientSince.getTime())) return false;
      return clientSince < silentDate;
    });

    if (silentClients.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Get last activity date for each silent client
    const silentClientIds = silentClients.map((c) => c.id);
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * ⚠️ `activity_date is not null` IS LOAD-BEARING, NOT TIDINESS.
     *
     * In Postgres, `ORDER BY activity_date DESC` sorts NULLS FIRST. This read
     * ordered descending and took the first row per contact as "the latest",
     * so a single activity row with no date became the newest activity — and
     * `new Date(null)` is the epoch.
     *
     * Measured on the reporting account 2026-12-04: one contact with 11
     * activities, exactly ONE of them undated, real latest 2026-10-13 (52
     * days). The card reported `avg_days_silent: 20791` — fifty-seven years —
     * and that figure crossed `avgDaysSilent >= 60`, so it also escalated the
     * card to CRITICAL. An owner with four clients would have been told their
     * client had been silent since 1970.
     *
     * Platform-wide: 70 undated activity rows, 7 contacts, 3 accounts.
     *
     * Same family as the ₪0 impact line and the 275% refund rate: an absent
     * value rendered as a measurement. Found by `npm run insight:dry-run`,
     * which is the only thing that looks at what a detector would actually say
     * about a real business.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const lastActivities = await detectorRows<{
      contact_id: string;
      activity_date: string | null;
    }>(userId, {
      entity: 'activities',
      where: [
        { field: 'contact_id', op: 'in', value: silentClientIds },
        { field: 'activity_date', op: 'is_not_null' },
      ],
      select: ['contact_id', 'activity_date'],
      /*
       * Newest first, and `is_not_null` above is what makes that safe:
       * Postgres sorts DESC as NULLS FIRST, so without the filter the first row
       * per contact would be an UNDATED one -- which is precisely how this
       * detector came to report 20,791 days. Both guards stay.
       */
      orderBy: [{ field: 'activity_date', dir: 'desc' }],
    });

    // Build map of last activity per client
    const lastActivityMap: Record<string, Date> = {};
    lastActivities.forEach((a) => {
      if (lastActivityMap[a.contact_id]) return;

      /*
       * NULL IS REJECTED BEFORE `new Date`, and that is the whole guard.
       *
       * `new Date(null)` is the EPOCH, not an invalid date — `getTime()`
       * returns 0, which is not NaN. So a NaN check alone accepts it, and the
       * row sails through as "last contacted on 1 January 1970".
       *
       * Exactly the shape of `Number(null) === 0`: the obvious guard passes the
       * one value it most needed to stop. The `.not('activity_date','is',null)`
       * filter above is the first line of defence; this is the line that does
       * not depend on it still being there.
       */
      if (a.activity_date === null || a.activity_date === undefined) return;

      const when = new Date(a.activity_date);
      if (Number.isNaN(when.getTime())) return;

      lastActivityMap[a.contact_id] = when;
    });

    // Calculate days silent for each client
    const now = new Date();
    const clientsWithDaysSilent = silentClients
      .map((client) => {
        /*
         * No activity at all falls back to when the relationship began, which
         * is a real answer: a client who has never been contacted has been
         * silent since they arrived.
         *
         * An UNREADABLE date is not an answer. It is dropped below rather than
         * turned into a figure — the whole point of this fix.
         */
        const fallback =
          client.created_at === null || client.created_at === undefined
            ? null
            : new Date(client.created_at);

        const lastActivity = lastActivityMap[client.id] ?? fallback;
        if (!lastActivity || Number.isNaN(lastActivity.getTime())) return null;

        const daysSilent = Math.floor((now.getTime() - lastActivity.getTime()) / (1000 * 60 * 60 * 24));
        /* A negative age means the clock and the row disagree; not a silence. */
        if (daysSilent < 0) return null;

        return { ...client, daysSilent, lastActivity };
      })
      .filter((client): client is NonNullable<typeof client> => client !== null);

    /*
     * Everything was dropped, so there is no silence to report.
     *
     * Reachable: a client whose only dated activity is unreadable and whose
     * `created_at` is also unreadable leaves nothing to measure. Without this
     * the average below divides by zero and the card reports NaN days — which
     * renders as "NaN days silent" or, worse, coerces to 0 somewhere downstream
     * and reads as "contacted today".
     */
    if (clientsWithDaysSilent.length === 0) {
      logger.debug(
        { userId, silentClients: silentClients.length },
        'Silent clients found but none had a readable date; reporting nothing'
      );
      this.logDetection(userId, null);
      return null;
    }

    // Calculate average days silent
    const avgDaysSilent = Math.round(
      clientsWithDaysSilent.reduce((sum, c) => sum + c.daysSilent, 0) / clientsWithDaysSilent.length
    );

    // Calculate severity
    const severity = this.definition.severityFn(silentClients.length, avgDaysSilent);

    // Estimate impact: each silent client represents LTV at risk
    const avgClientValue = await this.resolveAverageDealValue(userId);
    const estimatedLoss =
      avgClientValue === null ? undefined : silentClients.length * avgClientValue;

    const result = this.createDetectionResult({
      severity,
      metricKey: 'retention.clients_at_risk',
      currentValue: silentClients.length,
      baselineValue: 0,
      thresholdValue: 0,
      /*
       * Nothing changed by a hundred per cent.
       *
       * This detector counts: there is no baseline to have moved from, and a
       * hardcoded 100 reached the narrator as a real measurement. It produced
       * sentences like "a 100% increase in risk compared to your usual client
       * retention" and "a 100% increase in your expected cash flow" — arithmetic
       * presented as a trend, about a base of zero.
       *
       * `hasRealBaseline` now keeps the figure out of the prompt, but that guard
       * reads `baselineValue`, so it is the second line of defence. This is the
       * first: a count reports no change, because none was measured.
       */
      percentChange: 0,
      direction: 'above',
      affectedEntityType: 'contact',
      affectedEntityIds: silentClients.map((c) => c.id),
      affectedCount: silentClients.length,
      estimatedImpactUsd: estimatedLoss,
      impactDirection: 'loss',
      impactPeriod: 'monthly',
      processParameters: {
        days_threshold: daysThreshold,
        avg_days_silent: avgDaysSilent,
        tone: 'caring',
        contact_ids: silentClients.map((c) => c.id),
        contact_details: clientsWithDaysSilent.map((c) => ({
          id: c.id,
          name: `${c.first_name || ''} ${c.last_name || ''}`.trim() || c.email,
          days_silent: c.daysSilent,
          last_activity: c.lastActivity.toISOString(),
        })),
      },
    });

    this.logDetection(userId, result);
    return result;
  }
}
