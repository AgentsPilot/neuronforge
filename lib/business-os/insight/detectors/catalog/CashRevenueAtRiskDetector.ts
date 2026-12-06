/**
 * Revenue Sitting In The Pipeline
 *
 * One number for money the business has earned or been promised and has not
 * received. Every part of it is already reported somewhere — invoices on the
 * payments page, instalments on the plan, proposals in their own list — which
 * is exactly the problem: an owner has to open three screens and add up, and
 * nobody does that, so the total is never known.
 *
 * Two kinds of money, deliberately counted separately and then together:
 *
 *  - OWED. Work that has been priced and billed: issued invoices, and plan
 *    instalments still to come. The client has agreed; the cash has not moved.
 *  - QUOTED. Proposals sent and not yet answered. Nobody has agreed to this
 *    money yet, so it is softer — but it is the half that disappears silently
 *    if nobody follows up, and it is real enough to chase.
 *
 * It does NOT double-count an accepted proposal that has become an invoice:
 * only undecided proposals are quoted revenue, and once one is accepted its
 * invoice picks it up on the owed side.
 *
 * @see docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { BaseDetector } from './BaseDetector';
import { detectorRows } from '../detectorQuery';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { ISSUED_INVOICE_STATUSES } from '@/lib/repositories/PaymentRepository';
import type { DetectorDefinition, DetectionResult, InsightSeverity } from '../types';
/* Shared with the `invoice_unpaid` gap and the booking-unpaid card: one
   definition of whether the milestone chaser can still reach an invoice. */
import { chaserCanStillReach } from '@/lib/payments/overdueMilestones';

/** Instalment states that still owe money. */
const INSTALMENT_OUTSTANDING = new Set(['pending', 'scheduled', 'overdue', 'failed']);

/**
 * Proposal states where the client has not answered.
 *
 * `superseded` is excluded: a replaced quote is not a second opportunity, and
 * counting it would inflate the pipeline every time a price was revised.
 */
const PROPOSAL_OPEN = new Set(['sent', 'pending', 'viewed']);

/**
 * How long money must have been sitting before it counts as AT RISK.
 *
 * Nothing is at risk the moment it is raised. This detector had no age filter
 * at all, so an invoice created at 03:10 and paid at 03:56 produced a card
 * reading "$500 needs attention" — money that was never late, for a business
 * that already has `chase_overdue_invoices` to chase late invoices.
 *
 * Seven days matches `cash_ar_overdue`, so the two agree about when money
 * stops being simply outstanding and starts being a problem.
 */
const AT_RISK_AFTER_DAYS = 7;

/**
 * How many separate things must be sitting there.
 *
 * The advisor is for patterns, not for facts already visible on the payments
 * page and already handled by a chaser. One aged invoice is a row in a list;
 * three are a cash-flow shape the owner has not looked at as a total — which is
 * the whole reason this detector exists.
 */
const MIN_ITEMS = 3;

/** Below this the total is not worth a card of its own. */
const MIN_REPORTABLE = 1;

/*
 * The three row shapes, typed as they ARRIVE rather than as they are used.
 *
 * Money is `numeric` in Postgres and PostgREST returns it as a STRING, which is
 * why `toNumber` below accepts `number | string | null | undefined` and has
 * always needed to. Narrowing these to `number` would compile and quietly feed
 * it something else.
 */
interface InvoiceRow {
  id: string;
  amount: number | string | null;
  refunded_amount: number | string | null;
  currency: string | null;
  contact_id: string | null;
  due_date: string | null;
}

interface InstalmentRow {
  id: string;
  amount: number | string | null;
  currency: string | null;
  status: string | null;
  contact_id: string | null;
  /** With `invoice_id`, decides whether this period is a debt at all. */
  trigger: string | null;
  invoice_id: string | null;
}

interface ProposalRow {
  id: string;
  total: number | string | null;
  currency: string | null;
  status: string | null;
  contact_id: string | null;
}

export class CashRevenueAtRiskDetector extends BaseDetector {
  definition: DetectorDefinition = {
    id: 'cash_revenue_at_risk',
    name: 'Revenue In The Pipeline',
    category: 'cash_flow',
    description: 'Totals money that has been billed or quoted and has not arrived',

    watchedMetrics: ['cashflow.ar_total'],
    documentsEventTypes: [],

    baselineWindow: 'month',
    thresholdType: 'absolute',
    threshold: 0,
    direction: 'above',
    minSamples: MIN_ITEMS,

    severityFn: (total: number, owedShare: number): InsightSeverity => {
      /*
       * Severity follows what is OWED rather than the headline total. Quoted
       * money not yet answered is an ordinary state of business; money already
       * billed and not paid is the part that should raise a voice, so a large
       * pipeline made mostly of fresh quotes does not read as a crisis.
       */
      if (owedShare >= 5000) return 'high';
      if (owedShare >= 1000 || total >= 10000) return 'medium';
      return 'low';
    },

    // Chasing what is owed is the action; the existing process does it.
    pairedProcessId: 'chase_overdue_invoices',
    /*
     * Runs even while this category's vector is dark, because money owed is a sum of documents that exist, not a movement against a
     * baseline — the first unpaid invoice is as real as the fiftieth.
     */
    ignoresVectorMaturity: true,

    eligibleForAutomation: false,
    cooldownHours: 72,
  };

  constructor(supabase: SupabaseClient) {
    super(supabase);
  }

  async evaluate(userId: string): Promise<DetectionResult | null> {
    if (await this.isOnCooldown(userId)) {
      this.logDetection(userId, null);
      return null;
    }

    const agedBefore = new Date(Date.now() - AT_RISK_AFTER_DAYS * 86_400_000).toISOString();

    /*
     * A failed read here would understate the total, and an understated total
     * is worse than none: the owner would be told a smaller, confident-looking
     * figure and act on it. Nothing is reported unless every source answered.
     *
     * `named` keeps that guarantee through the move: `detectorRows` throws
     * where the old chain returned an `{ error }` this loop inspected, and a
     * bare `Promise.all` rejects with whichever read lost the race and no idea
     * which source it was. Same message, same refusal.
     */
    const named = <T>(source: string, read: Promise<T[]>): Promise<T[]> =>
      read.catch((err: unknown) => {
        throw new Error(
          `revenue_at_risk: ${source} unreadable — ${err instanceof Error ? err.message : String(err)}`
        );
      });

    const [invoices, instalments, proposals] = await Promise.all([
      named(
        'payment_invoices',
        detectorRows<InvoiceRow>(userId, {
          entity: 'invoices',
          where: [
            { field: 'status', op: 'in', value: [...ISSUED_INVOICE_STATUSES] },
            // Raised long enough ago to be a concern rather than a recent bill.
            { field: 'created_at', op: 'lt', value: agedBefore },
          ],
          select: ['id', 'amount', 'refunded_amount', 'currency', 'contact_id', 'due_date'],
        })
      ),

      named(
        'payment_plan_installments',
        detectorRows<InstalmentRow>(userId, {
          entity: 'installments',
          where: [{ field: 'created_at', op: 'lt', value: agedBefore }],
          // `trigger` and `invoice_id` decide whether this is a debt at all — see
          // the filter where the total is summed.
          select: ['id', 'amount', 'currency', 'status', 'contact_id', 'trigger', 'invoice_id'],
        })
      ),

      named(
        'proposals',
        detectorRows<ProposalRow>(userId, {
          entity: 'proposals',
          where: [{ field: 'created_at', op: 'lt', value: agedBefore }],
          select: ['id', 'total', 'currency', 'status', 'contact_id'],
        })
      ),
    ]);

    const contacts = new Set<string>();
    const entityIds: string[] = [];
    /*
     * The invoices alone, kept apart from the rest.
     *
     * `entityIds` is a mixed bag — invoice ids, instalment ids and proposal ids
     * in one array — and the detection reported it as `affectedEntityType:
     * 'contact'`, which was none of the three. The chaser paired with this
     * detector acts on invoices, so it refused every run with a 400 the owner
     * saw as a button that did nothing.
     *
     * The finding is still about all three (that is the point of this
     * detector: everything billed or quoted and not arrived). Only the ACTION
     * is narrower, so only the invoices travel as the entity ids.
     */
    const invoiceIds: string[] = [];

    /*
     * ─────────────────────────────────────────────────────────────────────────
     * THE FINDING COUNTS EVERYTHING OUTSTANDING. THE ACTION CHASES ONLY WHAT IS
     * ACTUALLY LATE.
     *
     * This detector ages by `created_at` — how long ago the bill was RAISED —
     * and that is right for the finding: "what have I billed or quoted that has
     * not arrived" is a question about the issue date.
     *
     * It was wrong for the ACTION. An invoice raised ten days ago on thirty-day
     * terms is outstanding and is not late, and every id here was handed to the
     * chase. Five real invoices went out that way, by up to NINETEEN days past
     * nothing — INV-00022, 23 and 24 were chased on 22 October against a due
     * date of 4 November.
     *
     * So the due date decides what may be chased, and `created_at` keeps
     * deciding what is counted. `sendInvoiceChase` refuses a not-yet-due
     * invoice as well; this stops the owner being OFFERED the button in the
     * first place, which is the honest half.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const todayKey = new Date().toISOString().slice(0, 10);

    /* This business's milestone days, so "past the chaser's reach" is measured
       against what IT is set to rather than the module default.
       `overdueMilestones` owns that default; this must not be a third copy. */
    /*
     * The owner's reminder schedule, through the repository.
     *
     * NOT through BizQL: `business_profile` is declared `queryable: false` and
     * `validatePlan` refuses a find on it. Configuration is a repository read —
     * CLAUDE.md rule 1 — and the same choice as `cash_booking_unpaid` and
     * `sys_automation_unadopted`.
     */
    const profile = await businessProfileRepository.findByUserId(userId);
    if (profile.error) throw profile.error;

    const chaserMilestones = ((
      profile.data as { payment_overdue_reminder_days?: number[] } | null
    )?.payment_overdue_reminder_days ?? null) as number[] | null;

    let invoiceOwed = 0;
    for (const row of invoices) {
      const outstanding = toNumber(row.amount) - toNumber(row.refunded_amount);
      if (outstanding <= 0) continue;
      invoiceOwed += outstanding;
      entityIds.push(String(row.id));

      /*
       * CHASEABLE means the chaser has already given up on it.
       *
       * `dueKey < todayKey` alone said "late", and late by one day belongs to
       * the milestone chaser. This card's paired process installs an AGENT
       * whose find starts after day 7, so a business whose clients settle on
       * day 5 was offered an agent with nothing to do — the finding right, the
       * offer empty.
       *
       * `chaserCanStillReach` is the same predicate the `invoice_unpaid` gap
       * uses, so the day arithmetic stays in one place.
       */
      const dueKey = row.due_date ? String(row.due_date).slice(0, 10) : null;
      if (dueKey && dueKey < todayKey) {
        const daysOverdue = Math.round(
          (Date.parse(`${todayKey}T00:00:00Z`) - Date.parse(`${dueKey}T00:00:00Z`)) / 86_400_000
        );
        if (daysOverdue > 0 && !chaserCanStillReach(daysOverdue, chaserMilestones)) {
          invoiceIds.push(String(row.id));
        }
      }

      if (row.contact_id) contacts.add(String(row.contact_id));
    }

    let instalmentOwed = 0;
    for (const row of instalments) {
      if (!INSTALMENT_OUTSTANDING.has(String(row.status ?? '').toLowerCase())) continue;
      /*
       * A phase nobody has billed is not at risk — it has not been asked for.
       *
       * A `trigger: 'manual'` stage with no invoice is a phase of a quoted job
       * waiting on the OWNER to say the work happened. Counting it here put the
       * whole remaining value of every quoted job into a card about money the
       * CLIENT is late on, and the card's own action is "chase overdue invoices"
       * — so the owner was being pointed at their client over a bill that was
       * never sent. The work it needs is on the Needs-you card, as
       * `stage_awaiting_completion`.
       *
       * A DATED stage stays counted: the client agreed to pay on a date, and that
       * is a real receivable whether or not its invoice has been raised yet.
       */
      if (row.trigger === 'manual' && !row.invoice_id) continue;
      const amount = toNumber(row.amount);
      if (amount <= 0) continue;
      instalmentOwed += amount;
      entityIds.push(String(row.id));
      if (row.contact_id) contacts.add(String(row.contact_id));
    }

    let quoted = 0;
    let openProposals = 0;
    for (const row of proposals) {
      if (!PROPOSAL_OPEN.has(String(row.status ?? '').toLowerCase())) continue;
      const amount = toNumber(row.total);
      if (amount <= 0) continue;
      quoted += amount;
      openProposals += 1;
      entityIds.push(String(row.id));
      if (row.contact_id) contacts.add(String(row.contact_id));
    }

    const owed = invoiceOwed + instalmentOwed;
    const total = owed + quoted;

    /*
     * A pattern, or nothing.
     *
     * One aged invoice is already on the payments page and already being chased;
     * saying it again here is noise dressed as insight. Three or more is a shape
     * the owner has not seen totalled, which is what this card is for.
     */
    if (total < MIN_REPORTABLE || contacts.size === 0 || entityIds.length < MIN_ITEMS) {
      this.logDetection(userId, null);
      return null;
    }

    const currency =
      invoices[0]?.currency ??
      instalments[0]?.currency ??
      proposals[0]?.currency ??
      undefined;

    const severity = this.definition.severityFn(total, owed);

    const result = this.createDetectionResult({
      severity,
      metricKey: 'cashflow.ar_total',
      currentValue: Math.round(total * 100) / 100,
      baselineValue: 0,
      thresholdValue: MIN_REPORTABLE,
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
      /*
       * What the chase can actually act on. The card still counts everything
       * outstanding; `process_parameters.entity_ids` below carries the full
       * mixed list for the narrative.
       */
      /*
       * No invoices this run, no button this run.
       *
       * What is outstanding can be entirely instalments and proposals, and the
       * invoice chase can touch neither — so offering it would render a control
       * that enqueues nothing. The FINDING still stands and is still worth
       * showing; only the action is withheld.
       */
      pairedProcessId: invoiceIds.length > 0 ? this.definition.pairedProcessId : undefined,
      /*
       * ─────────────────────────────────────────────────────────────────────
       * THE TYPE HAS TO MATCH THE COUNT, NOT THE IDS.
       *
       * This said `'invoice'` while `affectedCount` below counts PEOPLE, and
       * the narrator is handed both. On the reporting account it produced
       * "3 חשבוניות לא התקבלו, ₪8,246.69" — three invoices — when the truth
       * is three PEOPLE owing across sixteen invoices. INV-2: a number is the
       * thing it is labelled as.
       *
       * `affectedEntityIds` stays as the invoices, because that is what the
       * chase acts on and what the coverage split needs. The two fields
       * answer different questions and only the count has a label.
       * ─────────────────────────────────────────────────────────────────────
       */
      affectedEntityType: 'contact',
      affectedEntityIds: invoiceIds,
      /*
       * The ids are INVOICES, and the chase needs to know that.
       *
       * `affectedEntityType` above labels the count and must stay `contact`.
       * `InsightActionEnqueuer` routes on the ids' kind, so without this the
       * chase it offers was refused on every press: `chase_overdue_invoices`
       * accepts `invoice`, the detection said `contact`, and the owner got a
       * button that queued nothing. `insight-dry-run` flagged it; no static
       * test could, because the type is decided here at runtime.
       */
      actionEntityType: 'invoice',
      // The number the owner acts on is how many PEOPLE to chase, not how many
      // documents exist — one client with three unpaid instalments is one call.
      affectedCount: contacts.size,
      estimatedImpactUsd: Math.round(total * 100) / 100,
      impactDirection: 'opportunity',
      impactPeriod: 'monthly',
      processParameters: {
        currency,
        // Everything outstanding, of all three kinds. `affectedEntityIds` above
        // is the invoices alone, because that is all the chase can act on.
        entity_ids: entityIds,
        chaseable_invoices: invoiceIds.length,
        owed_total: Math.round(owed * 100) / 100,
        quoted_total: Math.round(quoted * 100) / 100,
        invoice_owed: Math.round(invoiceOwed * 100) / 100,
        instalment_owed: Math.round(instalmentOwed * 100) / 100,
        open_proposals: openProposals,
        people_to_chase: contacts.size,
      },
    });

    this.logDetection(userId, result);
    return result;
  }
}

function toNumber(value: number | string | null | undefined): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}
