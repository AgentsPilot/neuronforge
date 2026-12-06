/**
 * Cash AR Aging Detector
 *
 * Detects invoices aging into harder-to-collect buckets (30-60d, 60-90d, 90+d).
 * Escalates collection priority based on age.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import { runBusinessQuery } from '@/lib/business-os/bizql';
import type { FindQuery, FindResult } from '@/lib/business-os/bizql/types';

/** Ceilings, so a reported count is never a page size. */
const OVERDUE_CEILING = 500;
const CONTACT_CEILING = 500;
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';

interface AgingBucket {
  range: string;
  invoices: Array<{ id: string; amount: number; daysOverdue: number; contactId?: string }>;
  total: number;
}

export class CashArAgingDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'cash_ar_aging',
    name: 'AR Aging Alert',
    category: 'cash_flow',
    description: 'Detects invoices aging into 60+ day buckets',

    watchedMetrics: ['cashflow.ar_aging'],
    documentsEventTypes: ['invoice.overdue', 'ar.aged'],

    baselineWindow: 'month',
    thresholdType: 'absolute',
    threshold: 0, // Any invoice in 60+ bucket
    direction: 'above',
    minSamples: 1,

    severityFn: (bucket90Plus: number, bucket6090: number): InsightSeverity => {
      if (bucket90Plus >= 2) return 'critical';
      if (bucket90Plus >= 1 || bucket6090 >= 3) return 'high';
      if (bucket6090 >= 1) return 'medium';
      return 'low';
    },

    pairedProcessId: 'chase_overdue_invoices',
    /*
     * Runs even while this category's vector is dark, because an invoice crossing into an older bucket is a dated fact about that
     * invoice, independent of how many others there have ever been.
     */
    ignoresVectorMaturity: true,

    eligibleForAutomation: true,
    cooldownHours: 72, // 3 days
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
     * ─────────────────────────────────────────────────────────────────────────
     * THE EXACT DRIFT BizQL WAS BUILT TO END.
     *
     * This read `.in('status', ['sent', 'overdue'])`, and BizQL's own header
     * names this file: "'Which invoice statuses count as unpaid' is currently
     * written in at least three places (CashArAgingDetector,
     * semantic-schema.ts, and the v2 chat prompt) and they can drift."
     *
     * `{ $semantic: 'unpaid' }` reads the one declaration instead —
     * `invoices.status.semanticTerms.unpaid` — which carries its own reasoning:
     * it "deliberately excludes `refunded` AND `partially_refunded`, because
     * money that was paid and returned is not money still owed, and the part of
     * it that was kept is not owed either." A hand-written list cannot carry
     * that, and this one did not.
     *
     * The tenant boundary also stops being this file's job: the compiler forces
     * `user_id` from the context, not from anything the query could say.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const invoiceResult = (await runBusinessQuery(
      {
        op: 'find',
        entity: 'invoices',
        where: [
          { field: 'status', op: 'in', value: [{ $semantic: 'unpaid' }] },
          { field: 'due_date', op: 'lt', value: now.toISOString() },
          { field: 'amount', op: 'gt', value: 0 },
        ],
        select: ['id', 'amount', 'due_date', 'contact_id', 'invoice_number'],
        limit: OVERDUE_CEILING,
      } as FindQuery,
      { userId, consumer: 'detector' }
    )) as FindResult;

    /*
     * `amount` is typed loosely on purpose: `payment_invoices.amount` is
     * `numeric`, which PostgREST returns as a STRING, and the `parseFloat`
     * below has always relied on that. Narrowing it to `number` here would
     * compile and then silently change what `parseFloat` receives.
     */
    const overdueInvoices = invoiceResult.rows as unknown as Array<{
      id: string;
      amount: string;
      due_date: string;
      contact_id?: string;
      invoice_number: string;
    }>;

    if (overdueInvoices.length === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Calculate aging buckets
    const buckets: Record<string, AgingBucket> = {
      '30-60': { range: '30-60 days', invoices: [], total: 0 },
      '60-90': { range: '60-90 days', invoices: [], total: 0 },
      '90+': { range: '90+ days', invoices: [], total: 0 },
    };

    overdueInvoices.forEach((inv) => {
      const dueDate = new Date(inv.due_date);
      const daysOverdue = Math.floor((now.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
      const amount = parseFloat(inv.amount || '0');

      const invoiceData = {
        id: inv.id,
        amount,
        daysOverdue,
        contactId: inv.contact_id,
        invoiceNumber: inv.invoice_number,
      };

      if (daysOverdue >= 90) {
        buckets['90+'].invoices.push(invoiceData);
        buckets['90+'].total += amount;
      } else if (daysOverdue >= 60) {
        buckets['60-90'].invoices.push(invoiceData);
        buckets['60-90'].total += amount;
      } else if (daysOverdue >= 30) {
        buckets['30-60'].invoices.push(invoiceData);
        buckets['30-60'].total += amount;
      }
      // 0-30 days handled by existing cash_ar_overdue detector
    });

    // Only fire if invoices in 60+ bucket
    const bucket6090Count = buckets['60-90'].invoices.length;
    const bucket90PlusCount = buckets['90+'].invoices.length;

    if (bucket6090Count === 0 && bucket90PlusCount === 0) {
      this.logDetection(userId, null);
      return null;
    }

    // Calculate severity
    const severity = this.definition.severityFn(bucket90PlusCount, bucket6090Count);

    // Total at risk
    const totalAtRisk = buckets['60-90'].total + buckets['90+'].total;
    const totalInvoices = bucket6090Count + bucket90PlusCount;

    // Get contact names
    const contactIds = [
      ...buckets['60-90'].invoices.map((i) => i.contactId),
      ...buckets['90+'].invoices.map((i) => i.contactId),
    ].filter(Boolean) as string[];

    let contactNames: Record<string, string> = {};
    if (contactIds.length > 0) {
      /*
       * The names, also through BizQL — so the scoping note this used to carry
       * is no longer a thing a reader has to trust. `.in('id', …)` alone IS a
       * cross-tenant read under the service role; the compiler now adds the
       * owner filter whether or not anybody remembers to.
       */
      const contactResult = (await runBusinessQuery(
        {
          op: 'find',
          entity: 'contacts',
          where: [{ field: 'id', op: 'in', value: [...new Set(contactIds)] }],
          select: ['id', 'first_name', 'last_name', 'email'],
          limit: CONTACT_CEILING,
        } as FindQuery,
        { userId, consumer: 'detector' }
      )) as FindResult;

      const contacts = contactResult.rows as unknown as Array<{
        id: string;
        first_name: string | null;
        last_name: string | null;
        email: string | null;
      }>;

      contactNames = contacts.reduce((acc, c) => {
        const name = `${c.first_name || ''} ${c.last_name || ''}`.trim();
        /*
         * A contact with neither a name nor an email is left OUT of the map
         * rather than keyed to an empty string. The caller falls back to its
         * own wording for a missing name, and `'' ` on a card reads as a bug.
         */
        const label = name || c.email;
        if (label) acc[c.id] = label;
        return acc;
      }, {} as Record<string, string>);
    }

    const result = this.createDetectionResult({
      severity,
      metricKey: 'cashflow.ar_aging',
      currentValue: totalInvoices,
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
      affectedEntityType: 'invoice',
      affectedEntityIds: [
        ...buckets['90+'].invoices.map((i) => i.id),
        ...buckets['60-90'].invoices.map((i) => i.id),
      ],
      affectedCount: totalInvoices,
      estimatedImpactUsd: totalAtRisk,
      impactDirection: 'loss',
      impactPeriod: 'monthly',
      processParameters: {
        escalation_tone: 'firm',
        total_at_risk: totalAtRisk,
        buckets: {
          '30-60': {
            count: buckets['30-60'].invoices.length,
            total: buckets['30-60'].total,
          },
          '60-90': {
            count: bucket6090Count,
            total: buckets['60-90'].total,
            invoices: buckets['60-90'].invoices.map((i) => ({
              ...i,
              contactName: i.contactId ? contactNames[i.contactId] : null,
            })),
          },
          '90+': {
            count: bucket90PlusCount,
            total: buckets['90+'].total,
            invoices: buckets['90+'].invoices.map((i) => ({
              ...i,
              contactName: i.contactId ? contactNames[i.contactId] : null,
            })),
          },
        },
      },
    });

    this.logDetection(userId, result);
    return result;
  }
}
