/**
 * Turn one payment-plan stage into an invoice.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE PATH, TWO TRIGGERS.
 *
 * A quoted job's money arrives stage by stage, and a stage becomes billable in
 * one of two ways:
 *
 *   `trigger: 'manual'`  a MILESTONE. No date can decide it — the money falls
 *                        due when the owner says the work happened. Triggered by
 *                        `POST /api/business-os/payment-stages/[id]/complete`.
 *   `trigger: 'date'`    an INSTALMENT. The quote named a count and a period, so
 *                        the date was fixed the moment the client accepted.
 *                        Triggered by the payment-reminders cron.
 *
 * This function is the whole of what happens after either trigger, and it was
 * extracted from the manual route rather than written fresh. The dated half had
 * NOTHING: `ProposalAcceptanceService` raises one invoice for stage 1 and the
 * comment claiming "the rest are raised as they fall due" was describing code
 * that did not exist. The client was instead chased for a stage with no invoice,
 * which produced a dunning email with a blank invoice number and no way to pay.
 *
 * Extracted rather than copied so the two triggers cannot drift: a change to how
 * a stage is priced, dated or described has one place to land.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * BILLING TWICE IS THE FAILURE THAT MATTERS.
 *
 * Everything else here is recoverable; an extra invoice is money the client does
 * not owe, in their inbox, with the business's name on it. The claim below is
 * the guard: a conditional UPDATE the database permits exactly once, so two
 * clicks, two tabs, or a cron overlapping itself all reach the same row and only
 * the first wins. That is why the status moves BEFORE the invoice is created and
 * is rolled back if it cannot be.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/services/PaymentStageBillingService
 */

import type { NextRequest } from 'next/server';

import { createLogger } from '@/lib/logger';
import { supabaseServer } from '@/lib/supabaseServer';
import { auditLog } from '@/lib/services/AuditTrailService';
import { paymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';
import { paymentPlanRepository } from '@/lib/repositories/PaymentPlanRepository';
import { findOpenStripeBillForPeriod } from '@/lib/payments/planPeriodBill';
import { sendInvoice } from '@/lib/services/InvoiceDeliveryService';
import {
  dueDateKeyForTerms,
  resolveTermsDays,
  termsValueForDays,
} from '@/lib/payments/paymentTerms';
import { userPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';
import { safeTimezone } from '@/lib/scheduling/businessTime';

const logger = createLogger({ service: 'PaymentStageBilling' });

export interface BillStageOptions {
  /** Passed to `sendInvoice` and the audit entry. Absent for the cron. */
  request?: NextRequest;
  /**
   * The invoice's due date, where the caller knows better than the terms.
   *
   * The dated path passes the STAGE's own `due_date`: the quote promised the
   * money on that day, and re-deriving it from the terms at billing time would
   * quietly move the date the client agreed to. The manual path passes nothing,
   * because a milestone has no date until it is billed and the terms are the
   * only answer.
   */
  dueDate?: string | null;
  /**
   * Only bill a stage of this kind.
   *
   * The manual route never set this and so could bill a dated stage if the UI
   * ever offered the button; the cron sets `'date'` so it can never reach a
   * milestone that is waiting on the owner. Absent means either.
   */
  expectTrigger?: 'date' | 'manual';
  /** The audit action to record. Milestones and instalments are not the same event. */
  auditAction?: string;
}

export type BillStageFailure =
  /** Already billed, already paid, the wrong trigger, or not this user's. */
  | 'already_done'
  | 'claim_failed'
  | 'invoice_failed';

export interface BillStageResult {
  invoiceId: string | null;
  amount: number | null;
  currency: string | null;
  /** The line description, which the caller may want for its own audit trail. */
  description: string | null;
  failure: BillStageFailure | null;
}

interface PlanSaleNaming {
  /** The service's name, else the plan's. */
  name: string;
  serviceId: string | null;
  /** How many payments this sale has, for "(2/2)". */
  count: number;
}

/**
 * The name and count a quote-less plan stage is invoiced under.
 *
 * `null` when the stage names no plan, or the plan cannot be read: the caller
 * then keeps its old wording rather than failing a bill over a label.
 *
 * The count is this SALE's live payments, not the plan template's
 * `installment_count`: a template can be stale against the sale's own rows.
 * Cancelled ones are left out, floored at this stage's own number so the label
 * can never read "2/1".
 */
async function planSaleNaming(
  stage: {
    payment_plan_id?: string | null;
    booking_id?: string | null;
    installment_number?: number | null;
  },
  userId: string
): Promise<PlanSaleNaming | null> {
  if (!stage.payment_plan_id) return null;

  try {
    const { data: plan } = await supabaseServer
      .from('payment_plans')
      .select('name, service_id')
      .eq('id', stage.payment_plan_id)
      .eq('user_id', userId)
      .maybeSingle();

    if (!plan) return null;

    const { data: service } = plan.service_id
      ? await supabaseServer
          .from('scheduling_services')
          .select('service_name')
          .eq('id', plan.service_id)
          .eq('user_id', userId)
          .maybeSingle()
      : { data: null };

    const name = (service?.service_name as string | undefined) || (plan.name as string | undefined);
    if (!name) return null;

    let live = 0;
    if (stage.booking_id) {
      const { count } = await supabaseServer
        .from('payment_plan_installments')
        .select('id', { count: 'exact', head: true })
        .eq('payment_plan_id', stage.payment_plan_id)
        .eq('booking_id', stage.booking_id)
        .eq('user_id', userId)
        .neq('status', 'cancelled');
      live = count ?? 0;
    }

    return {
      name,
      serviceId: (plan.service_id as string | null) ?? null,
      count: Math.max(live, Number(stage.installment_number) || 1),
    };
  } catch (err) {
    logger.warn({ err, paymentPlanId: stage.payment_plan_id }, 'Could not name the plan stage');
    return null;
  }
}

/**
 * Claim one stage and raise its invoice.
 *
 * Never throws: every caller is either an HTTP handler that owes the client a
 * status code or a cron row that must not take its batch down with it.
 */
export async function billStage(
  stageId: string,
  userId: string,
  options: BillStageOptions = {}
): Promise<BillStageResult> {
  const log = logger.child({ stageId, userId });
  const empty: BillStageResult = {
    invoiceId: null,
    amount: null,
    currency: null,
    description: null,
    failure: null,
  };

  try {
    /*
     * The claim. Conditional on the stage still being pending and unbilled,
     * which the database permits exactly once — see the note at the top of this
     * file for why that is the only thing standing between a client and a
     * duplicate invoice.
     *
     * `completed_at` is stamped only for a milestone: it records that the OWNER
     * said the work happened. A dated stage was never completed by anyone, and
     * writing the column there would invent an event.
     */
    const claim: Record<string, unknown> = { status: 'billed' };
    if (options.expectTrigger !== 'date') {
      claim.completed_at = new Date().toISOString();
    }

    let claimQuery = supabaseServer
      .from('payment_plan_installments')
      .update(claim)
      .eq('id', stageId)
      .eq('user_id', userId)
      .eq('status', 'pending')
      .is('invoice_id', null);

    if (options.expectTrigger) {
      claimQuery = claimQuery.eq('trigger', options.expectTrigger);
    }

    const { data: stage, error: claimError } = await claimQuery.select('*').maybeSingle();

    if (claimError) {
      log.error({ err: claimError }, 'Could not claim the stage');
      return { ...empty, failure: 'claim_failed' };
    }

    if (!stage) {
      // Already billed, already paid, the wrong trigger, or not this user's.
      // All the same answer: there is nothing here to do, and saying so is not
      // an error.
      return { ...empty, failure: 'already_done' };
    }

    /*
     * ── A PERIOD STRIPE HAS ALREADY BILLED IS NOT BILLED AGAIN ────────────────
     *
     * The claim above refuses a period that names a bill. It could not refuse
     * one whose bill exists but was never joined to it: Stripe raises a card
     * plan's later bills itself, `mirrorPlanBill` reflected them without saying
     * which period they were for, and once the subscription ended the cron's
     * stranded-period rule reached that still-`pending` period and billed it a
     * second time. Live case 2026-11-25/26 (test mode), five bookings.
     *
     * The mirror now joins its bills as it writes them. This is the net under
     * that join, for one that failed or a bill mirrored before it existed: an
     * open, unjoined Stripe bill for the same booking and the same money is
     * taken as this period's, joined, and nothing new is raised. Only a card
     * plan's period can have one (`subscription_id`), so quote stages,
     * milestones and invoice-based plans skip the read entirely.
     *
     * Here, after the claim, so both triggers (the cron and the manual route)
     * get it, and so the row is held while it is decided. A question that
     * cannot be answered releases the claim and bills nothing this run: a
     * period billed an hour late is a delay, one billed twice is not.
     */
    const covered = await findOpenStripeBillForPeriod(stage, log);

    if (covered.error) {
      await supabaseServer
        .from('payment_plan_installments')
        .update({ status: 'pending', completed_at: null })
        .eq('id', stage.id)
        .eq('user_id', userId)
        /* Only undo OUR claim: never a write that landed in between. */
        .eq('status', 'billed')
        .is('invoice_id', null);

      log.warn({ err: covered.error }, 'Could not tell whether Stripe already billed this period; not billing it this run');
      return { ...empty, failure: 'claim_failed' };
    }

    if (covered.invoiceId) {
      const { data: joined, error: joinError } = await paymentPlanRepository.linkPeriodToExistingBill(
        userId,
        stage.id as string,
        covered.invoiceId,
        'billed'
      );

      if (joinError) {
        /* Release the claim, or the period sits `billed` with no bill, which
           nothing will ever revisit. The next run asks again. */
        await supabaseServer
          .from('payment_plan_installments')
          .update({ status: 'pending', completed_at: null })
          .eq('id', stage.id)
          .eq('user_id', userId)
          /* Only undo OUR claim: never a write that landed in between. */
          .eq('status', 'billed')
          .is('invoice_id', null);

        log.error({ err: joinError, invoiceId: covered.invoiceId }, 'Could not join the period to its existing Stripe bill');
        return { ...empty, failure: 'claim_failed' };
      }

      log.info(
        { invoiceId: covered.invoiceId, joined },
        'Period already has an open Stripe bill; joined it instead of billing again'
      );

      /* `already_done`: the cron counts it skipped and the manual route answers
         that the stage is already billed, which is the truth. */
      return { ...empty, invoiceId: covered.invoiceId, failure: 'already_done' };
    }

    // The client's details, for the invoice. Read from the proposal's contact
    // rather than the booking, because the money belongs to the quote.
    const { data: contact } = await supabaseServer
      .from('crm_contacts')
      .select('first_name, last_name, email')
      .eq('id', stage.contact_id)
      .eq('user_id', userId)
      .maybeSingle();

    const { data: proposal } = await supabaseServer
      .from('proposals')
      .select('title, currency, payment_terms_days')
      .eq('id', stage.proposal_id)
      .eq('user_id', userId)
      .maybeSingle();

    /*
     * ── A PLAN WITH NO QUOTE IS NAMED BY ITS SERVICE ──────────────────────────
     *
     * This function was written for quotes, so the line was the quote's title
     * and fell back to "Work" when there was none. A service sold in payments
     * (an invoice-based plan) has no quote, so its second payment went out as
     * "Work (2)": no service named, and not linked to the service either.
     *
     * Payment 1 of the same sale is raised by `BookingLifecycleService` as
     * "<service> (1/<count>)" with the service linked, so the later payments
     * now say the same thing the same way.
     */
    const servicePlan = proposal ? null : await planSaleNaming(stage, userId);

    /*
     * The same terms the deposit got.
     *
     * A stage billed six weeks after acceptance still belongs to the job that
     * was agreed — so it inherits the quote's terms, not whatever the business
     * default happens to be by then.
     */
    const { data: profile } = await supabaseServer
      .from('business_profiles')
      .select('invoice_payment_terms_days')
      .eq('user_id', userId)
      .maybeSingle();

    const termsDays = resolveTermsDays(
      proposal?.payment_terms_days,
      profile?.invoice_payment_terms_days
    );

    const numberResult = await paymentInvoiceRepository.getNextInvoiceNumber(userId);
    const description = servicePlan
      ? stage.label
        ? `${servicePlan.name}: ${stage.label}`
        : `${servicePlan.name} (${stage.installment_number}/${servicePlan.count})`
      : stage.label
        ? `${proposal?.title ?? 'Work'}: ${stage.label}`
        : `${proposal?.title ?? 'Work'} (${stage.installment_number})`;

    const amount = Number(stage.amount);

    /*
     * The manual path (no stage date) counts the terms from TODAY WHERE THE
     * BUSINESS IS. `dueDateFromTerms` stepped from the UTC date, so a milestone
     * billed between local midnight and about 02:00 or 03:00 in Israel was due
     * one day short of its terms (invoice SA review, item a). A zone that cannot
     * be read counts in UTC, as before. The dated path keeps the stage's own date.
     */
    const dueDate =
      options.dueDate ||
      dueDateKeyForTerms(termsDays, safeTimezone((await userPreferencesRepository.findTimezone(userId)).data));

    /*
     * ── THE TERMS ARE READ OFF THE DUE DATE THE INVOICE ACTUALLY CARRIES ─────
     *
     * A dated stage keeps its own due date (see `BillStageOptions.dueDate`), but
     * the terms were still the quote's or the business's default. Billed on the
     * day it falls due, the invoice said "net 30" over a due date of today: two
     * different answers to "when do I pay" on one document.
     *
     * The same rule Payment 1 uses in `BookingLifecycleService`: the days from
     * now to the due date, so a stage billed on its day reads "due on receipt".
     * A milestone passes no date, its due date comes from the terms, and the
     * label is unchanged.
     */
    const invoiceTermsDays = options.dueDate
      ? Math.max(
          0,
          Math.round((new Date(`${dueDate}T12:00:00Z`).getTime() - Date.now()) / 86_400_000)
        )
      : termsDays;

    const { data: invoice, error: invoiceError } = await paymentInvoiceRepository.create({
      user_id: userId,
      contact_id: stage.contact_id,
      booking_id: stage.booking_id,
      invoice_number: numberResult.data || `INV-${Date.now()}`,
      amount,
      currency: stage.currency,
      // 'draft' — never 'pending', which the table's status check rejects.
      // `sendInvoice` moves it to 'sent'.
      status: 'draft',
      line_items: [{ description, quantity: 1, unit_price: amount, amount }],
      due_date: dueDate,
      payment_terms: termsValueForDays(invoiceTermsDays),
      notes: null,
      internal_notes: null,
      sent_at: null,
      paid_at: null,
      client_name: contact
        ? [contact.first_name, contact.last_name].filter(Boolean).join(' ') || null
        : null,
      client_email: contact?.email || null,
      /* What was billed, for the revenue-by-service breakdown, as Payment 1. */
      service_id: servicePlan?.serviceId ?? null,
    } as never);

    if (invoiceError || !invoice) {
      /*
       * Roll the claim back.
       *
       * Otherwise the stage is marked billed and nothing bills it — the exact
       * state this function exists to prevent, and one nobody can escape,
       * because the claim above will not fire twice.
       */
      await supabaseServer
        .from('payment_plan_installments')
        .update({ status: 'pending', completed_at: null })
        .eq('id', stage.id)
        .eq('user_id', userId);

      log.error({ err: invoiceError }, 'Could not raise the stage invoice');
      return { ...empty, failure: 'invoice_failed' };
    }

    const invoiceId = (invoice as { id: string }).id;

    /*
     * The link `settleInvoice` follows to move this stage to paid.
     *
     * Scoped to the owner: an id is not a permission, and this runs as the
     * service role, so RLS will not catch a stray one either.
     */
    await supabaseServer
      .from('payment_plan_installments')
      .update({ invoice_id: invoiceId })
      .eq('id', stage.id)
      .eq('user_id', userId);

    /*
     * AWAITED — and that is the whole fix.
     *
     * ───────────────────────────────────────────────────────────────────────────
     * This was a floating promise, on the reasoning that a transport failure is
     * something the owner resends rather than a reason to unwind a billed stage.
     * The reasoning is right and the mechanism was not: this runs in a Vercel
     * serverless function, and once the route returns its response the instance
     * is frozen. A send still in flight is killed with it.
     *
     * So the stage was billed, the invoice existed, and the client was never
     * told. The owner then pressed "send invoice" by hand and it arrived —
     * because THAT route awaits the same call. Every path that works awaits it;
     * this one and the proposal-acceptance route were the two that did not.
     *
     * Intermittent, not absent: a fast send sometimes finished before the
     * freeze, which is exactly what makes it hard to report.
     *
     * Failure is still non-fatal. Nothing is rethrown, the stage stays billed
     * and the caller still gets its success — the only change is that the send
     * is given time to happen.
     * ───────────────────────────────────────────────────────────────────────────
     */
    try {
      /*
       * `sendInvoice` REPORTS failure, it does not throw it.
       *
       * A bare `catch` caught nothing: a client with no email address, or a
       * transport error, resolved successfully and the stage looked
       * billed-and-sent when nothing had left. The returned error is the only
       * thing that knows.
       */
      const sent = await sendInvoice({
        invoiceId,
        userId,
        request: options.request,
        /* A billed stage: the owner's mark or the stage's own date set it off. */
        sender: 'system:stage_billing',
      });

      if (sent.error) {
        log.error(
          { err: sent.error, invoiceId },
          'Stage billed but the invoice email did not go out'
        );
      }
    } catch (err) {
      log.error({ err, invoiceId }, 'Stage invoice send threw');
    }

    auditLog({
      action: options.auditAction ?? 'PAYMENT_MILESTONE_COMPLETED',
      userId,
      entityType: 'payment_plan_installment',
      entityId: stage.id,
      resourceName: description,
      request: options.request,
    }).catch(err => log.error({ err }, 'Audit failed'));

    log.info({ invoiceId, amount, trigger: stage.trigger }, 'Stage billed');

    return {
      invoiceId,
      amount,
      currency: stage.currency,
      description,
      failure: null,
    };
  } catch (error) {
    log.error({ err: error }, 'Stage billing failed');
    return { ...empty, failure: 'claim_failed' };
  }
}
