/**
 * Conversion Follow-up Overdue Detector
 *
 * Detects CRM tasks that are past their due date and not completed.
 * Helps ensure timely follow-ups with leads and clients.
 *
 * A task on a contact the owner closed as `lost` or `archived` is not counted
 * (OD-8, 2026-12-10; definition version 2): there is nobody left to follow up,
 * and OD-6 says a handled issue must not alert again. A task on an ACTIVE
 * client still counts, because moving someone to a client stage does not do
 * the task ("send the treatment plan" is still owed). `past_client` is not on
 * the owner's list and stays counted. A task with no contact stays counted.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import { detectorRows } from '../detectorQuery';
import { DETECTOR_DEFINITION_VERSIONS } from '../definitionVersions';
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';

/** Stage types whose people have no follow-up left to do (OD-8). */
const CLOSED_CONTACT_STAGE_TYPES = new Set(['lost', 'archived']);

export class ConvFollowupOverdueDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'conv_followup_overdue',
    name: 'Follow-ups Overdue',
    category: 'conversion',
    description: 'Detects scheduled follow-up tasks past their due date',

    watchedMetrics: ['conversion.overdue_tasks'],
    documentsEventTypes: [],

    baselineWindow: 'week',
    thresholdType: 'absolute',
    threshold: 0, // Any overdue task
    direction: 'above',
    minSamples: 1,

    severityFn: (overdueCount: number, avgDaysOverdue: number): InsightSeverity => {
      if (overdueCount >= 10 || avgDaysOverdue >= 7) return 'critical';
      if (overdueCount >= 5 || avgDaysOverdue >= 3) return 'high';
      if (overdueCount >= 2 || avgDaysOverdue >= 1) return 'medium';
      return 'low';
    },

    /*

     * Advisory: nothing can run this yet.

     *

     * It used to name `task_reminder`, a process that was never built — so the card

     * offered "handle it for me", the server answered 404 on the process, and the

     * insight was never marked acted. Whatever fixes this is a different KIND of

     * action from the four that exist, which all send a message.

     *

     * Declaring nothing is honest: the card shows the finding without a button

     * that cannot work.

     */
    /*
     * Runs even while this category's vector is dark, because an overdue task is the owner's own note to themselves, and the `conv`
     * vector gates on website visitors — silencing this for every business that
     * takes its work by phone or referral.
     */
    ignoresVectorMaturity: true,

    /*
     * `claimType: 'instance'`.
     *
     * A count of specific overdue tasks the owner set herself. Each is in
     * `affectedEntityIds`; none of them is a proportion of anything.
     *
     * Declared rather than left to default: `effectiveClaimType` assumes
     * `rate` for an undeclared detector, which holds the card until the
     * vector is fully lit. For a claim that is true from the first row,
     * that is silence with no safety benefit. Hazard H15.
     */
    claimType: 'instance',

    eligibleForAutomation: false,
    /* Version 2 from OD-8 (tasks on lost or archived contacts not counted). */
    definitionVersion: DETECTOR_DEFINITION_VERSIONS.conv_followup_overdue,
    cooldownHours: 24,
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

    const now = new Date();

    /*
     * Overdue tasks, through BizQL.
     *
     * The two `.neq('status', …)` become one `not_in`, which is the same filter
     * stated once — and it is the shape the catalog can check, where two
     * chained negations are just two strings nobody validated.
     */
    const openOverdue = await detectorRows<{
      id: string;
      title: string;
      due_date: string;
      contact_id?: string;
      priority: string | null;
      created_at: string;
    }>(userId, {
      entity: 'tasks',
      where: [
        { field: 'status', op: 'not_in', value: ['completed', 'cancelled'] },
        { field: 'due_date', op: 'lt', value: now.toISOString() },
      ],
      select: ['id', 'title', 'due_date', 'contact_id', 'priority', 'created_at'],
      orderBy: [{ field: 'due_date', dir: 'asc' }],
    });

    if (openOverdue.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Get contact info (and stage, OD-8) for affected tasks
    const contactIds = [...new Set(openOverdue.map((t) => t.contact_id).filter(Boolean))];
    let contactNames: Record<string, string> = {};
    let closedContactIds = new Set<string>();

    if (contactIds.length > 0) {
      /*
       * The names, also through BizQL. The scoping note this carried is no
       * longer something a reader has to trust: `.in('id', …)` alone IS a
       * cross-tenant read under the service role, and the compiler now adds
       * the owner filter whether or not anybody remembers to.
       */
      const [contacts, stages] = await Promise.all([
        detectorRows<{
          id: string;
          first_name: string | null;
          last_name: string | null;
          email: string | null;
          stage: string | null;
        }>(userId, {
          entity: 'contacts',
          /*
           * Filtered, because `contact_id` is optional on a task and an
           * `undefined` in an `in` list is a malformed filter rather than a
           * no-op. BizQL would refuse it; better not to build it.
           */
          where: [
            {
              field: 'id',
              op: 'in',
              value: contactIds.filter((id): id is string => typeof id === 'string'),
            },
          ],
          select: ['id', 'first_name', 'last_name', 'email', 'stage'],
        }),
        /* Stage keys are per account; the type carries the meaning (OD-8). */
        detectorRows<{ stage_key: string | null; stage_type: string | null }>(userId, {
          entity: 'pipeline_stages',
          select: ['stage_key', 'stage_type'],
        }),
      ]);

      contactNames = contacts.reduce((acc, c) => {
        const label = `${c.first_name || ''} ${c.last_name || ''}`.trim() || c.email;
        /* Left out rather than keyed to '', which reads as a bug on a card. */
        if (label) acc[c.id] = label;
        return acc;
      }, {} as Record<string, string>);

      const closedStageKeys = new Set(
        stages
          .filter((row) => CLOSED_CONTACT_STAGE_TYPES.has(String(row.stage_type)))
          .map((row) => String(row.stage_key))
      );
      closedContactIds = new Set(
        contacts.filter((c) => c.stage && closedStageKeys.has(c.stage)).map((c) => c.id)
      );
    }

    const overdueTasks = openOverdue.filter(
      (t) => !(t.contact_id && closedContactIds.has(t.contact_id))
    );

    if (overdueTasks.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Calculate days overdue for each task
    const tasksWithOverdue = overdueTasks.map((task) => {
      const dueDate = new Date(task.due_date);
      const daysOverdue = Math.floor((now.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
      return { ...task, daysOverdue };
    });

    // Calculate average days overdue
    const avgDaysOverdue = Math.round(
      tasksWithOverdue.reduce((sum, t) => sum + t.daysOverdue, 0) / tasksWithOverdue.length
    );

    // Calculate severity
    const severity = this.definition.severityFn(overdueTasks.length, avgDaysOverdue);

    // Estimate impact: each overdue task represents missed opportunity
    // This business's own figure, not a constant — see BaseDetector.
    const avgDealValue = await this.resolveAverageDealValue(userId);
    // This business's own rate, from who has actually paid it — null when
    // there is too little history to divide. See BaseDetector.
    const conversionRate = await this.resolveLeadConversionRate(userId);
    const estimatedLoss =
      avgDealValue === null || conversionRate === null
        ? undefined
        : overdueTasks.length * avgDealValue * conversionRate;

    // Group by priority
    const priorityBreakdown = overdueTasks.reduce((acc, t) => {
      const priority = t.priority || 'normal';
      acc[priority] = (acc[priority] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    const result = this.createDetectionResult({
      severity,
      metricKey: 'conversion.overdue_tasks',
      currentValue: overdueTasks.length,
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
      affectedEntityType: 'task',
      affectedEntityIds: overdueTasks.map((t) => t.id),
      affectedCount: overdueTasks.length,
      estimatedImpactUsd: estimatedLoss,
      impactDirection: 'opportunity',
      impactPeriod: 'weekly',
      processParameters: {
        avg_days_overdue: avgDaysOverdue,
        priority_breakdown: priorityBreakdown,
        task_ids: overdueTasks.map((t) => t.id),
        task_details: tasksWithOverdue.map((t) => ({
          id: t.id,
          title: t.title,
          days_overdue: t.daysOverdue,
          priority: t.priority || 'normal',
          contact_name: t.contact_id ? contactNames[t.contact_id] : null,
        })),
      },
    });

    this.logDetection(userId, result);
    return result;
  }
}
