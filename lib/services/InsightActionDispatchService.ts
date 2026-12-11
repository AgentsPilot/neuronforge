/**
 * Draining the insight-action queue.
 *
 * Reap, claim, check, send, close — the §8.1 shape, fourth application after
 * payment reminders, the daily briefing and lead responses.
 *
 * ---------------------------------------------------------------------------
 * EVERY CHECK HAPPENS HERE, AT THE MOMENT OF SENDING
 *
 * Not at enqueue. A row can sit in this queue for minutes or, after a failure
 * and a backoff, for hours, and in that time the world moves: the invoice gets
 * paid, the appointment is cancelled, the client is deleted, the owner turns
 * the automation off. Checking at enqueue would mean acting on a world that no
 * longer exists, and it would also leave every other path in — a manual
 * trigger, a replay, a second enqueuer — free to bypass the check entirely.
 *
 * So the question this file asks of every row is not "was this a good idea
 * when it was queued" but "is this still true right now".
 *
 * SKIPPING IS A NORMAL OUTCOME
 *
 * Most rows that do not send are not failures. The invoice was paid, the
 * booking moved, the cap was reached. Those close as `skipped` with a reason
 * the owner can read, and are never retried, because retrying them would be
 * retrying a decision rather than an error.
 * ---------------------------------------------------------------------------
 *
 * @see supabase/migrations/20260917_insight_actions.sql
 * @see docs/architecture/BUSINESS_OS_EVENT_DRIVEN_MIGRATION_PLAN.md §8.1
 */

import { createLogger } from '@/lib/logger';
import { invoicePayLink } from '@/lib/payments/invoicePayLink';
import { platformOrigin } from '@/lib/utils/origins';
import { supabaseServer } from '@/lib/supabaseServer';
import {
  insightActionRepository,
  type InsightAction,
  type InsightActionKind,
} from '@/lib/repositories/InsightActionRepository';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import { paymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';
/* The settled test the money module owns — status AND `paid_at`, "because they
   can disagree: a processor webhook may stamp `paid_at` before the status
   transition lands". A statement must not list money that has arrived. */
import { isSettledInvoice } from '@/lib/payments/invoiceSettlement';
import { paymentReminderRepository } from '@/lib/repositories/PaymentReminderRepository';
import { leadResponseRepository } from '@/lib/repositories/LeadResponseRepository';
/* Which meeting the safety-net reminder is for (ClickUp 1gaepaw0wjg). */
import { meetingsToJudge, nextUpcomingSlot, readMeetingsForBookings } from '@/lib/scheduling/meetingFacts';
import { meetingGateKey } from '@/lib/business-os/gaps/meetingQueue';
import { schedulingBookingRepository, schedulingServiceRepository } from '@/lib/repositories/SchedulingRepository';
import { resolveEmailBranding } from '@/lib/email/branding';
import { sendEmail, type SendEmailResult } from '@/lib/notifications/emailTransport';
import {
  generateChaseInvoiceEmail,
  generateOutstandingStatementEmail,
  generateFollowupNudgeEmail,
  generateBookingReminderEmail,
  type EmailTone,
  type NudgeReason,
} from '@/lib/email/templates/insight-actions';
import type { Locale } from '@/lib/i18n/config';
import {
  preSendGate,
  mayProceed,
  refusalReason,
  recordSendFailed,
  isDefiniteRejection,
  supersedeAfterOwnerSend,
  type SendOrigin,
} from '@/lib/business-os/jobs/preSendGate';
import type { GateSender } from '@/lib/business-os/jobs/jobs';
import type { HandlerFacts } from '@/lib/business-os/jobs/whoHandles';
/* The business's calendar date and its own chase days, for the not-yet-due
   refusal and the agent's statement window (invoice SA review). */
import { AGENT_TAIL_STARTS_AFTER_DAYS } from '@/lib/business-os/jobs/senderOrder';
import { agentStatementStartsAfter, isAgentStatement } from '@/lib/business-os/jobs/agentStatements';
import { userPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';
import { businessDateKey, FALLBACK_TIMEZONE, shiftBusinessDateKey } from '@/lib/scheduling/businessTime';
import { calendarDaysBetween } from '@/lib/payments/reminderSchedule';
import { isStrangerEmailEnquiry } from '@/lib/business-os/leads/emailEnquiry';
import { stillAStranger } from '@/lib/business-os/leads/stillAStranger';
import { createHandlerFactsCache } from '@/lib/business-os/jobs/loadHandlerFacts';
import { jobForProcess } from '@/lib/business-os/insight/kernel/TriggerableProcesses';

const logger = createLogger({ service: 'InsightActionDispatchService' });

/**
 * Lease and batch, sized against the route's `maxDuration = 60`.
 *
 * The lease must EXCEED maxDuration or the reaper reclaims a row that is still
 * being worked on, and the client is written to twice.
 */
export const LEASE_SECONDS = 90;
export const MAX_ATTEMPTS = 5;
export const BATCH = 50;

/**
 * How long a row waits when the pre-send gate could not tell who handles the
 * job (Learning Loop Phase A, J-R5 send half). The attempt is given back
 * (SA SR-11), so this only spaces the retries.
 */
const GATE_DEFER_MS = 15 * 60_000;

/**
 * How many of one kind a business may send in a day.
 *
 * A cap, not a target. The failure it prevents is a detector firing on forty
 * contacts at once and the platform mailing all forty in the owner's name
 * before anyone notices — which would be indistinguishable from the owner
 * spamming their own client list.
 */
const DAILY_CAP: Record<InsightActionKind, number> = {
  chase_invoice: 20,
  followup_nudge: 15,
  booking_reminder: 50,
};

/** Invoice states that mean there is nothing left to chase. */
const INVOICE_SETTLED = new Set(['paid', 'refunded', 'partially_refunded', 'cancelled', 'void']);

export interface DrainResult {
  reaped: number;
  claimed: number;
  sent: number;
  skipped: number;
  failed: number;
  /** The gate could not tell who handles it; waiting, no attempt spent (Phase A 5a, SR-11). */
  deferred?: number;
}

export async function drainInsightActions(): Promise<DrainResult> {
  const runnerId = crypto.randomUUID();
  const result: DrainResult = { reaped: 0, claimed: 0, sent: 0, skipped: 0, failed: 0, deferred: 0 };

  // Reaper first, so rows abandoned by a dead runner are eligible for this pass.
  result.reaped = (await insightActionRepository.reapStale(LEASE_SECONDS, MAX_ATTEMPTS)).length;

  const claimed = await insightActionRepository.claimDue(runnerId, BATCH);
  result.claimed = claimed.length;
  if (claimed.length === 0) return result;

  logger.info({ runnerId, claimed: claimed.length, reaped: result.reaped }, 'Draining insight actions');

  const factsFor = createHandlerFactsCache();

  for (const action of claimed) {
    try {
      const outcome = await dispatch(action, factsFor);

      if (outcome.deferred) {
        /* Not sent, not closed, attempt given back (SA SR-11). */
        await insightActionRepository.defer(
          action.id,
          action.attempts,
          new Date(Date.now() + GATE_DEFER_MS).toISOString()
        );
        result.deferred = (result.deferred ?? 0) + 1;
      } else if (outcome.sent) {
        await insightActionRepository.markSent(action.id);
        result.sent += 1;
      } else {
        await insightActionRepository.markSkipped(action.id, outcome.reason ?? 'not sent');
        result.skipped += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Retryable until the reaper's dead-letter says otherwise. A provider
      // blip should not permanently lose a message the owner asked for.
      await insightActionRepository.markFailed(action.id, message, action.attempts < MAX_ATTEMPTS);
      result.failed += 1;
      logger.error({ err: error, actionId: action.id, kind: action.kind }, 'Insight action failed');
    }
  }

  /* Logged once per run, not once per row (SA SR-11). */
  if (result.deferred) {
    logger.warn({ deferred: result.deferred }, 'Some insight actions wait: who handles them could not be read this run');
  }

  return result;
}

interface Outcome {
  sent: boolean;
  reason?: string;
  /**
   * NOTHING WAS SENT AND NOTHING IS WRONG.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `sent: false` covered two completely different situations, and every caller
   * had to treat them the same because nothing distinguished them:
   *
   *   a FAULT          no email address on the invoice, the invoice is gone,
   *                    the chase history could not be read. Somebody has to do
   *                    something.
   *
   *   a NO-OP          already chased inside the cooldown, not due yet, the
   *                    client has paid. The guard worked. There is nothing to
   *                    send and nothing to fix.
   *
   * Conflating them broke a live agent. `chase_overdue_invoices` found two
   * invoices, both already chased this week, so both were correctly refused —
   * and the run was recorded as failed, the queue dead-lettered it, and the
   * owner's dashboard read "לא יכול לרוץ / cannot run" with
   *
   *   "all 2 items failed … Could not chase that invoice: already chased
   *    within 7 days"
   *
   * under an agent that was behaving exactly as designed. An agent that reports
   * itself broken for doing the right thing is worse than one that is silent,
   * because the owner's next move is to switch it off.
   *
   * `reason` still says what happened either way, so a surface that wants to
   * explain a quiet run still can.
   * ───────────────────────────────────────────────────────────────────────────
   */
  skipped?: true;
  /**
   * The pre-send gate could not tell who handles the job (Learning Loop Phase
   * A, J-R5 send half). Not sent and not a decision: a queue puts the row back
   * to wait without spending an attempt, an agent simply does not stamp it so
   * its next run asks again (SA SR-11).
   */
  deferred?: true;
  /**
   * HELD for the owner's OK (Learning Loop Phase A slice 7, A2-R3): nothing
   * was sent, and the decision row is now a Needs-you item. Always with
   * `skipped`, so a run that held a send is reported as successful, never
   * failed; this flag is what lets the run's output count it as held.
   */
  held?: true;
  /** The gate's decision row, when it recorded one. */
  decisionId?: string | null;
}

/**
 * Turn a transport result into an outcome this queue understands.
 *
 * The distinction that matters: a `blocked` result is a FINAL decision, not a
 * delivery failure. The recipient never agreed to marketing, or the tenant has
 * no postal address — retrying produces the same answer every time, so throwing
 * here would hand the row to the reaper and have it retried until it
 * dead-letters. It is a skip, which is exactly what InsightActionRepository's
 * own doc comment describes ("the client unsubscribed, the guardrail refused").
 *
 * A genuine send error still throws, because that one IS worth retrying.
 */
function outcomeFromSend(result: SendEmailResult): Outcome {
  if (result.blocked) return { sent: false, reason: `not sent: ${result.blocked}` };
  if (!result.sent) throw new Error(result.error ?? 'send failed');
  return { sent: true };
}

/** One row: check it is still true, render it, send it. */
async function dispatch(
  action: InsightAction,
  /** One facts load per user per run (Phase A 5b, SA R-3); absent, the gate loads its own. */
  factsFor?: (userId: string) => Promise<HandlerFacts>
): Promise<Outcome> {
  /*
   * The cap, counted at the choke point and excluding this row.
   *
   * `countSentSince` filters `status = 'sent'` and `id != this one`, which
   * matters because the row asking has already been moved to `processing` by
   * the claim — counting itself would let a single action block itself once the
   * cap was one away.
   */
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const alreadySent = await insightActionRepository.countSentSince(
    action.user_id,
    action.kind,
    since,
    action.id
  );

  if (alreadySent >= DAILY_CAP[action.kind]) {
    /* A cap we chose. Reaching it is the cap doing its job. */
    return { sent: false, skipped: true, reason: `daily cap for ${action.kind} reached (${DAILY_CAP[action.kind]})` };
  }

  const ctx = await contextFor(
    action.user_id,
    (action.payload.tone as EmailTone | undefined) ?? 'friendly'
  );
  if (!ctx) return { sent: false, reason: 'business no longer exists' };

  switch (action.kind) {
    case 'chase_invoice':
      return chaseInvoice(action, ctx);
    case 'followup_nudge':
      return followupNudge(action, ctx, factsFor ? await factsFor(action.user_id) : undefined);
    case 'booking_reminder':
      return bookingReminder(action, ctx, factsFor ? await factsFor(action.user_id) : undefined);
    default:
      // A kind the CHECK constraint allows but this file has not learned yet.
      // Skipped rather than failed: retrying will not teach it.
      return { sent: false, reason: `unknown kind: ${action.kind}` };
  }
}

/*
 * The agent's two invoice rules live in `jobs/agentStatements.ts`, so the
 * Needs-you card reads the same answers (owner decision 2026-12-09).
 * Re-exported under the names this file's callers and tests already use.
 */
export { agentStatementStartsAfter };

/** The agent's OWN earlier statements among a client's recent overdue reminders. */
export function agentsOwnStatements<T extends { metadata?: Record<string, unknown> | null }>(rows: T[]): T[] {
  return rows.filter(row => isAgentStatement(row.metadata));
}

interface Context {
  businessName: string;
  locale: Locale;
  tone: EmailTone;
  branding: Awaited<ReturnType<typeof resolveEmailBranding>>;
}

/**
 * Everything an outbound message needs about the business, read once.
 *
 * Lifted out of `dispatchOne` so `sendInvoiceChase` can be called from outside
 * the queue without a second copy of the same four reads. The queue still
 * builds it once per row it claims, which is where it always was.
 */
async function contextFor(userId: string, tone: EmailTone = 'friendly'): Promise<Context | null> {
  const { data: profile } = await businessProfileRepository.findByUserId(userId);
  if (!profile) return null;

  const locale = (profile.language ?? 'en') as Locale;

  return {
    businessName: profile.company_name ?? 'Your business',
    locale,
    tone,
    branding: await resolveEmailBranding(userId, locale, profile as never),
  };
}

async function chaseInvoice(action: InsightAction, ctx: Context): Promise<Outcome> {
  if (!action.invoice_id) return { sent: false, reason: 'no invoice on the action' };

  /*
   * The advisor is never the owner of `invoice_chase` (SA ruling W-Q11, A0-R22,
   * J-R6). New enqueues are refused since slice 2; a row queued before that
   * still drains, and reaches the gate as the advisor, which refuses it
   * `owned_by:<handler>`. It is never sent and never held.
   */
  return sendInvoiceChase(action.invoice_id, action.user_id, ctx, {
    sender: 'advisor:chase_overdue_invoices',
    origin: { queue: 'insight_actions', rowId: action.id },
  });
}

/**
 * Chase ONE invoice, by its id.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SAME SEND, REACHABLE FROM OUTSIDE THE QUEUE.
 *
 * This was the body of `chaseInvoice` above and still is: one chase, one
 * template, one set of refusals, whoever asks. It is exported because the
 * automation agent has to reach it, and an agent can only call a plugin
 * action — so `invoices.remind` in the catalog delegates here.
 *
 * Without it the agent's plan called `send_invoices`, which is
 * `InvoiceDeliveryService`: the INVOICE itself with its PDF. The one path
 * built to take invoice chasing over permanently would have re-sent the
 * original bill rather than saying it was late, and the client would have
 * received the same document twice with nothing explaining why.
 *
 * `ctx` is optional so the queue, which already built it once for a batch,
 * does not read the business profile again per row.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function sendInvoiceChase(
  invoiceId: string,
  userId: string,
  ctx: Context | undefined,
  /**
   * A PERSON asked for this one, right now.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The consent gate below asks "may we write to this business's clients" and
   * fails closed, which is right for every AUTOMATIC sender: a scheduled run, a
   * queue, an agent acting on its own.
   *
   * It is wrong for a button. An owner looking at a late invoice who presses
   * "send a reminder" has just given the only permission that question is
   * asking about, and refusing silently — the gate returns `skipped`, not an
   * error — would be a button that does nothing and says nothing.
   *
   * It bypasses the CONSENT read and nothing else. The settled-invoice check
   * still applies, because "the client paid between the press and the send" is
   * exactly as true for a person as for a queue, and chasing somebody for money
   * they have already sent is the worst thing this function can do.
   * ───────────────────────────────────────────────────────────────────────────
   */
  options: {
    askedByAPerson?: boolean;
    /*
     * Who is sending, for the one pre-send gate (Learning Loop Phase A 5a, SA
     * OQ-12). Required, no default: `owner` for a person (the chase button, the
     * chat), `agent:<id>` for an agent run, `advisor:chase_overdue_invoices`
     * for a queued advisor row (refused, W-Q11).
     */
    sender: GateSender;
    origin?: SendOrigin;
    /** One facts load per run, when the caller has many invoices to ask about. */
    facts?: HandlerFacts;
    /**
     * The owner's note above the chase's fixed copy (slice 7, "Edit and send"
     * on a held chase, section 2.3). Only the held-sends release passes it;
     * the template escapes it and never lets it replace the amount, the date
     * or the pay link.
     */
    ownerNote?: string;
  }
): Promise<Outcome> {
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * MAY WE WRITE TO THIS BUSINESS'S CLIENTS AT ALL?
   *
   * This function read no consent whatsoever. Three senders reach it, and the
   * scheduled chaser checks `chase_invoices_enabled` for itself — so the gap
   * was invisible from that side and complete from this one: an owner who never
   * answered the card, but installed the `chase_overdue_invoices` agent from an
   * insight, had the platform chasing their clients on their behalf with the
   * consent switch off.
   *
   * The agent's own `worksAlongside: 'chase_invoices'` says the two are halves
   * of one schedule. Only one half was asking.
   *
   * ASKED FIRST, before the invoice is even read. The question is not "is this
   * invoice chaseable" but "may we write to these people", and a business that
   * has not said yes is not a business whose records we need to open.
   *
   * FAILS CLOSED. An unreadable profile is not permission: the column defaults
   * to absent, and absent is not consent — the same direction
   * `getUserReminderConfig` fails in, and for the same reason.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const { data: consent, error: consentError } = options.askedByAPerson
    ? { data: null, error: null }
    : await supabaseServer
        .from('business_profiles')
        /* And the business's own overdue chase days, for the statement's
           window below: the agent picks up only after the chaser's last. */
        .select('chase_invoices_enabled, payment_overdue_reminder_days')
        .eq('user_id', userId)
        .maybeSingle();

  if (consentError) {
    return { sent: false, reason: 'could not read whether this business chases invoices' };
  }

  if (
    !options.askedByAPerson &&
    !(consent as { chase_invoices_enabled?: boolean } | null)?.chase_invoices_enabled
  ) {
    /* A no-op, not a failure: the owner has simply not asked for this, and a
       run that reports it as an error teaches them to ignore the report. */
    return { sent: false, skipped: true, reason: 'chasing unpaid invoices is not switched on' };
  }

  const { data: invoice } = await paymentInvoiceRepository.findById(invoiceId, userId);
  if (!invoice) return { sent: false, reason: 'invoice no longer exists' };

  // The check that matters most. Between queueing and sending, the client may
  // simply have paid — and chasing somebody for money they have already sent is
  // the worst thing this queue could do.
  if (INVOICE_SETTLED.has((invoice.status ?? '').toLowerCase())) {
    /* Paid between queueing and sending. The guard worked — chasing somebody
       for money they have already sent is the worst thing this queue could do,
       so not sending IS the success. */
    return { sent: false, skipped: true, reason: `invoice is ${invoice.status}` };
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * STATUS IS NOT ENOUGH TO SAY THE MONEY IS STILL OWED.
   *
   * `20260828d_invoice_refund_state.sql` says it outright: `refund_status` is
   * the field to read and `status` is a projection of it. An invoice refunded
   * WITHOUT having first been marked paid keeps `sent` or `overdue` for ever,
   * so the status test above passes it straight through.
   *
   * The deterministic chaser already refuses these — `processOverdueItems`
   * filters `refunded_at` and `refund_status` in its query, after two live
   * invoices were emailed to a client asking for money they had been refunded
   * in full, both showing PAID on their own Stripe page. This path is the
   * AGENT's, reached from `chase_overdue_invoices`, and it carried no such
   * test: the same two invoices would have gone out from here.
   *
   * Nothing is in that state today, which is exactly why it needed closing
   * now rather than after it happened again.
   *
   * `paid_at` is the other half, for the same reason `isSettledInvoice` reads
   * it: a processor webhook may stamp the time before the status transition
   * lands, so the two can disagree for a window.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const refundState = (invoice.refund_status ?? '').toLowerCase();

  if (invoice.refunded_at || (refundState && refundState !== 'none')) {
    return {
      sent: false,
      skipped: true,
      reason: `invoice was refunded (${invoice.refund_status ?? 'refunded_at set'})`,
    };
  }

  if (invoice.paid_at) {
    return { sent: false, skipped: true, reason: 'invoice carries a payment time' };
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * AND WHAT THE PLAN SAYS, WHICH THE INVOICE SOMETIMES DOES NOT.
   *
   * The check above trusts `payment_invoices.status`, and on a payment plan
   * that row can be stale. Observed 2026-11-15 on INV-00060:
   *
   *     invoice          status overdue · paid_at NULL
   *     transaction      succeeded ₪400 · invoice_id NULL
   *     instalment #1    paid · inv=290b54bf · tx=b07a3988
   *
   * The money arrived, the instalment recorded WHICH invoice and WHICH charge
   * settled it, and the invoice row was never moved. So the guard above saw an
   * unpaid bill and chased a client who had already paid — the one outcome this
   * function says it must never produce. Stripe's own pay page caught it and
   * warned the client, which is not a defence we should be relying on.
   *
   * So the instalment is asked too. It is a cheap read on a table that is
   * already the authority for what a plan has collected, and it fails OPEN on
   * purpose: an unreadable instalment must not stop a legitimate chase, only a
   * positive "this was paid" may.
   *
   * THIS IS A GUARD, NOT A FIX. The invoice is still wrong, and anything else
   * reading it — reporting, the owner's own screen — is still wrong with it.
   * Whatever settles a plan instalment needs to mark the invoice and link the
   * transaction; until it does, this stops the client being harmed by it.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const { data: paidInstalment } = await supabaseServer
    .from('payment_plan_installments')
    .select('id')
    .eq('user_id', userId)
    .eq('invoice_id', invoiceId)
    .eq('status', 'paid')
    .limit(1);

  if (paidInstalment && paidInstalment.length > 0) {
    return {
      sent: false,
      skipped: true,
      reason: 'invoice is paid',
    };
  }

  const to = invoice.client_email?.trim();
  if (!to) return { sent: false, reason: 'no email address for this invoice' };

  /*
   * Built here when the caller had none — an agent calls this one invoice at a
   * time and has no batch to amortise it over. The queue passes its own.
   */
  const context = ctx ?? (await contextFor(userId));
  if (!context) return { sent: false, reason: 'business no longer exists' };

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * NOT YET DUE IS NOT LATE. REFUSE IT.
   *
   * A business agrees payment terms with its client — the proposal's own
   * `payment_terms_days`, the business default, or thirty days — and
   * `dueDateFromTerms` turns that into this date. Chasing before it arrives is
   * asking for money the client does not owe yet, in the owner's name.
   *
   * It has happened. Five real invoices were chased ahead of their due date, by
   * up to NINETEEN days, every one of them selected by
   * `CashRevenueAtRiskDetector` — which ages invoices by `created_at`, how long
   * ago the bill was RAISED, rather than by when it falls due. An invoice
   * issued ten days ago on thirty-day terms is not late by any reading.
   *
   * Checked HERE because this is the one place every chase funnels through: the
   * scheduled reminder, the insight queue and the automation agent. Each
   * selector can be wrong on its own; this cannot.
   *
   * A missing due date is refused too. Without one there is no day to be late
   * on, and guessing one from the issue date is how this started.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const dueKey = invoice.due_date ? String(invoice.due_date).slice(0, 10) : null;

  if (!dueKey) return { sent: false, reason: 'invoice has no due date' };

  /*
   * Whole days, on the same footing `dueDateFromTerms` writes them, so an
   * invoice falling due today is not chased at half past midnight.
   *
   * TODAY ON THE BUSINESS'S CALENDAR, not in UTC (invoice SA review). The due
   * date is a calendar date the owner gave their client; in UTC the day turns
   * hours away from the owner's midnight, and for those hours an owner's press
   * could call an invoice overdue on its own due day. `user_preferences.
   * timezone` is the authority; none stored, or unreadable, is UTC as before.
   */
  const zone = await userPreferencesRepository.findTimezone(userId);
  const businessToday = businessDateKey(new Date(), zone.data ?? FALLBACK_TIMEZONE);
  if (dueKey >= businessToday) {
    /* Not overdue yet. Nothing to chase, nothing wrong. */
    return { sent: false, skipped: true, reason: `not due until ${dueKey}` };
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * HAS ANYONE ALREADY CHASED THIS INVOICE THIS WEEK?
   *
   * THE GAP THIS CLOSES. This function sent and recorded NOTHING, so nothing
   * anywhere could tell that a chase had gone out. Three callers reach it — the
   * scheduled reminder, the insight queue and a scheduled agent — and the
   * agent's plan believed it was deduped by a `sent_at` filter that reads the
   * INVOICE's own send date, a value that never changes. So:
   *
   *   • an agent on a daily cadence would chase the same client every morning
   *     until they paid, up to the 120 days its stop rule allows;
   *   • and the agent could land on the same morning as the milestone chaser,
   *     which is the collision the plan's `worksAlongside` note claims to
   *     prevent and had no mechanism for.
   *
   * `payment_reminders` is where the scheduled chaser already records its
   * overdue reminders, so reading it answers BOTH questions at once — and is
   * why this is a shared table rather than a private marker. `overdue` is the
   * existing type for exactly this; a new one would show as "Other" on the
   * admin queue page's fixed label table.
   *
   * Seven days, matching the window the agent's own plan describes. The
   * chaser writes 3 days before, on the due day, then 3 and 7 days overdue;
   * the collection agent takes over from day 8; and never two invoice emails
   * to one client within 3 days (that spacing lives in the pre-send gate).
   *
   * FAILS CLOSED. A read we cannot do is not permission to send: an unreadable
   * history is exactly when a duplicate is most likely.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const CHASE_COOLDOWN_DAYS = 7;
  const cooldownSince = new Date(
    Date.now() - CHASE_COOLDOWN_DAYS * 86_400_000
  ).toISOString();

  /*
   * ── AND IT IS ASKED OF THE CLIENT, NOT THE INVOICE ─────────────────────────
   *
   * The window above was right and the UNIT was wrong. Keyed on `invoice_id`, a
   * client holding three late invoices passed three times in one run: each
   * invoice had genuinely not been chased, and the person had been written to
   * twice already.
   *
   * Keyed on the contact, the first invoice sends one statement covering all
   * three and the other two skip as no-ops. That is where the consolidation
   * comes from — there is no grouping step anywhere, just the right key.
   *
   * An invoice with no contact falls back to its own id: an ad-hoc invoice
   * carrying an address and no CRM row is still chaseable, and keying it on a
   * null would suppress every other such invoice on the account.
   */
  const RECENT_STATUSES = [
    /* Cancelled and failed deliberately absent: one the owner called off is
       not in the client's inbox, and one that failed never arrived. */
    'pending',
    'processing',
    'sent',
  ] as const;

  /*
   * ── THE AGENT'S OWN CADENCE, NOT EVERY SENDER'S (owner decision 2026-12-09) ─
   *
   * This counted every overdue reminder to the client, the milestone CHASER's
   * included, so the chaser's day-7 reminder pushed the agent's first
   * statement to day 14. The schedule the owner chose is: chaser on days 3 and
   * 7, the agent from day 8, weekly after that, and never two invoice emails to
   * one client within 3 days. That last rule is the cross-sender gap and it is
   * enforced once, in the pre-send gate; repeating it here as a 7-day window
   * is what delayed the agent.
   *
   * So the weekly window counts only the agent's OWN statements: rows this
   * function wrote (`metadata.via: 'invoice_chase'`) that no person asked for
   * (`askedByAPerson`). With the chaser's day-7 reminder the agent's first
   * statement can go on day 10 (the gate's 3 days), then weekly.
   *
   * Read through `paymentReminderRepository.findRecentOverdueForClient`
   * (CLAUDE.md rule 1, SA re-review A-R1): `id, metadata`, scoped by `user_id`
   * (rule 4), newest first before the limit, the same statuses and window as
   * before.
   */
  const { data: recentChases, error: historyError } = await paymentReminderRepository.findRecentOverdueForClient({
    userId,
    contactId: invoice.contact_id ?? null,
    invoiceId,
    since: cooldownSince,
    statuses: RECENT_STATUSES,
  });

  if (historyError) {
    return { sent: false, reason: 'could not read this client chase history' };
  }

  const alreadyChased = agentsOwnStatements(
    (recentChases ?? []) as Array<{ metadata?: Record<string, unknown> | null }>
  );

  if (alreadyChased.length > 0 && !options.askedByAPerson) {
    /* THE COOLDOWN, WORKING. The whole point of this agent running daily is
       that most days it finds nothing new to do. */
    return { sent: false, skipped: true, reason: `already chased within ${CHASE_COOLDOWN_DAYS} days` };
  }

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * AND WHY A PERSON MAY PASS IT.
   *
   * The cooldown is about CADENCE, and its own line above says so: the point of
   * a daily agent is that most days it finds nothing new to do. It stops the
   * same invoice being chased every morning.
   *
   * An owner who opens a client's record, sees a bill eleven days late, and
   * presses "send a reminder" is not a daily sweep. They know they chased on
   * Monday; they are chasing again on purpose, often because the client replied
   * to something else, or promised to pay and did not.
   *
   * Refusing them was worse than useless: it returns `skipped`, not an error,
   * so before this the button appeared to do nothing at all.
   *
   * The guards that protect the CLIENT are untouched and still run below —
   * above all the settled check: if they have paid, not sending is the success,
   * for a person exactly as for the queue.
   * ───────────────────────────────────────────────────────────────────────────
   */

  const dueDate = new Date(invoice.due_date as string);
  /* Whole days late on the BUSINESS's calendar, the same count that decided
     the invoice is late above (SA impact audit S1). It was a UTC-instant
     subtraction: between local midnight and 02:00 or 03:00 in Israel a day-3
     invoice read "2 days", and the gate placed a day-8 invoice on day 7. */
  const daysOverdue = Math.max(0, calendarDaysBetween(dueKey, businessToday));

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * EVERYTHING ELSE THIS CLIENT IS BEHIND ON, PAST THE CHASER'S REACH.
   *
   * One email per client, so it has to say everything — otherwise the cooldown
   * above would suppress the second debt rather than include it, and a client
   * owing three invoices would be chased for one of them and never the rest.
   *
   * THE WINDOW IS THE CHASER'S COMPLEMENT: more than seven days past due. An
   * invoice at day three still belongs to `PaymentReminderService`, which will
   * name it on its own milestone; adding it here would chase one debt twice on
   * one morning in two different voices.
   *
   * The invoice the caller named is always included whatever its age — it has
   * already passed the not-yet-due refusal above, and the caller asked for it.
   *
   * Read at SEND time rather than taken from the agent's find, so anything
   * settled in between is simply absent from the statement. An unreadable list
   * falls back to the single invoice: one correct email beats none.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const payLinkFor = (row: { id: string; booking_id?: string | null }) =>
    invoicePayLink({
      invoiceId: row.id,
      bookingId: row.booking_id ?? null,
      userId,
      /* The portal where the invoice has a booking behind it, the invoice page
         where it does not — never `invoice.stripe.com`. A chase that lands on
         Stripe's own page shows the client a bill with no sign of the business
         chasing them, and for an invoice raised outside Stripe there was no
         hosted URL at all, so the chase offered no way to pay. */
      baseUrl: platformOrigin(),
    });

  const todayKey = businessToday;
  /*
   * Where the agent's stretch starts: the same `max(last overdue milestone,
   * AGENT_TAIL_STARTS_AFTER_DAYS)` that `invoiceChaseOrder` uses for the
   * agent's window (`senderOrder.ts`), read from the business's own chase
   * days, so the statement never lists an invoice the chaser is still
   * working (invoice SA review). With the owner's decision (overdue reminders
   * on days 3 and 7) that is day 8 onward. On the business's calendar, like
   * `todayKey`. The cooldown above stays the per-contact floor, as W-Q8 ruled.
   */
  const fromChaseDays = agentStatementStartsAfter(
    (consent as { payment_overdue_reminder_days?: number[] | null } | null)?.payment_overdue_reminder_days ?? null
  );
  /* Already at least the floor (`agentStatements.ts`); stated here as well so
     the boundary reads as the one rule at the point it is used. */
  const tailStartsAfter = Math.max(fromChaseDays, AGENT_TAIL_STARTS_AFTER_DAYS);
  const tailBoundary = shiftBusinessDateKey(todayKey, -tailStartsAfter);

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * A PERSON CHASING ONE INVOICE CHASES ONE INVOICE.
   *
   * Gathering the client's other debts is right for the AGENT, and the comment
   * above says why: it sends one email per client per week, so that email has
   * to say everything or the cooldown buries the rest.
   *
   * It is wrong for a button. An owner looking at `INV-00059` who presses
   * "send a reminder" expects a reminder about `INV-00059`. What arrived was a
   * statement headed "2 invoices in total" listing a second bill they had not
   * chosen to mention — and because the statement is built per CLIENT, every
   * button on every row of that client sent the identical email. Pressing on
   * three different invoices wrote the same letter three times.
   *
   * There is no cooldown to work around here either: a manual press already
   * passes it, so nothing is suppressed by naming one bill.
   *
   * `items` therefore stays at length one, and `generateChaseInvoiceEmail`
   * runs instead of the statement — the email that names THIS invoice, its due
   * date and how late it is.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const siblings =
    invoice.contact_id && !options.askedByAPerson
      ? (
          await paymentInvoiceRepository.list(userId, {
            contactId: invoice.contact_id,
            status: 'sent,overdue',
            limit: 50,
          })
        ).data ?? []
      : [];

  const statementRows = [
    invoice,
    ...siblings.filter(
      row =>
        row.id !== invoice.id &&
        !isSettledInvoice(row) &&
        !INVOICE_SETTLED.has((row.status ?? '').toLowerCase()) &&
        Boolean(row.due_date) &&
        /* Past the chaser's last word, and genuinely in the past. */
        String(row.due_date).slice(0, 10) < tailBoundary &&
        String(row.due_date).slice(0, 10) < todayKey
    ),
  ];

  const items = await Promise.all(
    statementRows.map(async row => ({
      invoiceNumber: row.invoice_number ?? '',
      amount: Number(row.amount ?? 0),
      currency: row.currency ?? 'USD',
      dueDate: row.due_date ? new Date(row.due_date as string) : null,
      daysOverdue: row.due_date
        ? Math.max(0, calendarDaysBetween(String(row.due_date).slice(0, 10), businessToday))
        : 0,
      payUrl: await payLinkFor(row as { id: string; booking_id?: string | null }),
    }))
  );

  /*
   * ONE ITEM KEEPS THE ORDINARY CHASE.
   *
   * A statement of one is a table with a single row, and the single-invoice
   * template says it better: it can name the invoice in the subject line, which
   * is the half a client reads before deciding whether to open anything.
   */
  const { subject, html } =
    items.length > 1
      ? generateOutstandingStatementEmail({
          clientName: invoice.client_name?.trim() || 'there',
          businessName: context.businessName,
          items,
          branding: context.branding,
          locale: context.locale,
          tone: context.tone,
        })
      : generateChaseInvoiceEmail({
          clientName: invoice.client_name?.trim() || 'there',
          businessName: context.businessName,
          invoiceNumber: invoice.invoice_number ?? '',
          amount: Number(invoice.amount ?? 0),
          currency: invoice.currency ?? 'USD',
          dueDate,
          daysOverdue,
          payUrl: items[0]?.payUrl ?? null,
          branding: context.branding,
          locale: context.locale,
          tone: context.tone,
          ownerNote: options.ownerNote ?? null,
        });

  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE ONE PRE-SEND GATE (Learning Loop Phase A slice 5a, S-3, S-4, S-5).
   *
   * After every refusal above (consent, settled, refunded, not yet due, the
   * per-contact cooldown) and immediately before the transport. The invoice is
   * placed on its timeline by how late it is today: the chaser owns its
   * milestones, the collection agent the stretch after the later of the last
   * milestone and day 7 (W-Q8), the owner the rest. A person is recorded as
   * `owner` and never refused. The invoice was read user-scoped above (SR-12).
   * ───────────────────────────────────────────────────────────────────────────
   */
  const gate = await preSendGate({
    userId,
    jobId: 'invoice_chase',
    entity: { type: 'invoice', id: invoiceId, ageDays: daysOverdue, since: String(invoice.due_date) },
    contactId: invoice.contact_id ?? null,
    /* The client claim's key when there is no CRM contact (SA R5). */
    recipientEmail: to,
    sender: options.sender,
    origin: options.origin ?? {},
    amount: Number(invoice.amount ?? 0),
    currency: invoice.currency ?? null,
    /* Every invoice the message asks for, the anchor first (SA CR8-1): a
       statement names its siblings too, and each is checked in its own
       currency. Read from the rows, not `items`, whose currency defaults. */
    amounts: statementRows.map(row => ({ amount: Number(row.amount ?? 0), currency: row.currency ?? null })),
    /* Stored only if the gate holds it (A2-R1): what the held card shows. */
    message: {
      kind: 'invoice_chase',
      subject,
      invoiceNumber: invoice.invoice_number ?? null,
      clientName: invoice.client_name?.trim() || null,
      dueDate: dueKey,
      daysOverdue,
      invoicesNamed: items.length,
    },
    ...(options.facts ? { facts: options.facts } : {}),
  });

  if (!mayProceed(gate)) {
    /* Data, never an error (A2-R3): another sender owns it, it already went,
       or it waits for the owner's OK (slice 7: the run still succeeds). */
    return {
      sent: false,
      skipped: true,
      reason: refusalReason(gate),
      decisionId: gate.decisionId,
      ...(gate.defer ? { deferred: true as const } : {}),
      ...(gate.verdict === 'hold' ? { held: true as const } : {}),
    };
  }

  // Chasing an unpaid invoice is transactional: it is about a debt the
  // recipient already owes, not an attempt to sell them anything.
  const sendResult = await sendEmail({
    kind: 'transactional',
    to: [to],
    subject,
    html,
    // Was missing, so this went out branded "NeuronForge" with no reply path
    // back to the business that is actually owed the money.
    ownerUserId: userId,
    /*
     * Flagged urgent only once the money is actually late, which is the same
     * line the subject branches on. A chase sent before the due date is a
     * courtesy and must not arrive with a red exclamation on it — and a sender
     * who marks everything urgent teaches every client and filter to ignore
     * the flag. See `urgent` on `SendEmailBase` for what the three headers
     * buy, and which client ignores them.
     */
    urgent: daysOverdue > 0,
  });

  /* A definite rejection releases the claim, so a retry is not blocked (W-Q5).
     On the owner path that also means nothing is superseded below (SR-6). */
  if (!sendResult.sent && isDefiniteRejection(sendResult)) await recordSendFailed(gate, userId);

  const outcome = outcomeFromSend(sendResult);

  /* The owner's send went: close what the automatic senders had queued for this
     invoice as `sent_by_owner`. Only now, never before (SR-6, J-R8). */
  if (outcome.sent && options.sender === 'owner') {
    await supersedeAfterOwnerSend({ userId, jobId: 'invoice_chase', entityId: invoiceId, decisionId: gate.decisionId });
  }

  /*
   * Recorded only once it actually went.
   *
   * Written AFTER the send, not before, so a refused or failed delivery does
   * not silence the next seven days of chasing — the client never heard from
   * us, so the cooldown has nothing to protect them from.
   *
   * Non-blocking: the email has already left, and failing the call now would
   * tell the caller nothing was sent when something was. The cost of a lost
   * row is one possible duplicate in seven days; the cost of treating a
   * successful send as a failure is a retry that definitely duplicates.
   */
  /*
   * ONE ROW PER ITEM THE STATEMENT LISTED, not one per email.
   *
   * The cooldown above reads by contact, so a single row would be enough to
   * suppress the next week — but the per-INVOICE history is what the milestone
   * chaser reads (`findRecentByInvoice`) and what the admin queue page shows.
   * Recording only the invoice that happened to trigger the send would leave
   * the other two looking never-chased, and the chaser would be free to name
   * one of them the next morning.
   */
  if (outcome.sent && invoice.contact_id) {
    const sentAt = new Date().toISOString();
    const numbered = new Map(statementRows.map(row => [row.invoice_number ?? '', row.id]));

    for (const item of items) {
      const rowId = numbered.get(item.invoiceNumber) ?? invoiceId;

      const { error: recordError } = await paymentReminderRepository.create({
        user_id: userId,
        invoice_id: rowId,
        contact_id: invoice.contact_id,
        reminder_type: 'overdue',
        channel: 'email',
        scheduled_at: sentAt,
        sent_at: sentAt,
        status: 'sent',
        /* `consolidated` says this invoice was named in a statement rather than
           chased on its own, so the history can be read back honestly: three
           rows, one email. */
        metadata: {
          daysOverdue: item.daysOverdue,
          via: 'invoice_chase',
          consolidated: items.length > 1 ? items.length : undefined,
          /* So a count of what the platform did on its own can leave out what
             the owner sent by pressing the button. */
          askedByAPerson: options.askedByAPerson ? true : undefined,
          /* Who sent it, so the agent's weekly cadence can read its own
             statements exactly (`agentsOwnStatements`). */
          sender: options.sender,
        },
      } as never);

      if (recordError) {
        logger.error(
          { err: recordError, invoiceId: rowId },
          'Chased an invoice but could not record it; a duplicate is possible within the cooldown'
        );
      }
    }
  }

  return outcome;
}

/**
 * How long a lead-response chase suppresses the insight nudge.
 *
 * Time-boxed rather than permanent. `lead_responses` sends at most one invite
 * and one chase per contact, ever — the table's UNIQUE (contact_id, kind) sees
 * to that — so after those two it falls silent for good. A lead who has heard
 * nothing for a month is genuinely cold again, and muting the nudge forever
 * would mean the platform never follows up with them at all.
 */
const CHASE_SUPPRESSES_NUDGE_DAYS = 30;

async function followupNudge(action: InsightAction, ctx: Context, facts?: HandlerFacts): Promise<Outcome> {
  if (!action.contact_id) return { sent: false, reason: 'no contact on the action' };

  const { data: contact } = await crmContactRepository.findById(action.contact_id, action.user_id);
  if (!contact) return { sent: false, reason: 'contact no longer exists' };

  /*
   * OQ-14 (Learning Loop Phase A 5a-X): the advisor never writes first to a
   * stranger who emailed in. The contact was read user-scoped just above; the
   * gate's `email_enquiry` job refuses every sender but the owner, and the
   * refusal is recorded. The job gate below (5b) runs for everyone else.
   */
  const contactFacts = contact as { source?: string | null; tags?: string[] | null };
  /* Only while still a stranger (SA CR5a-2): once they booked, paid or were
     written to, they are a client like any other. */
  if (
    isStrangerEmailEnquiry({ source: contactFacts.source ?? null, tags: contactFacts.tags ?? null }) &&
    (await stillAStranger(action.user_id, action.contact_id))
  ) {
    const decision = await preSendGate({
      userId: action.user_id,
      jobId: 'email_enquiry',
      entity: { type: 'contact', id: action.contact_id },
      contactId: action.contact_id,
      sender: 'advisor:send_followup_nudge',
      origin: { queue: 'insight_actions', rowId: action.id },
    });
    return { sent: false, skipped: true, reason: refusalReason(decision) };
  }

  /*
   * Has the lead-response queue already chased this person?
   *
   * The two systems say the same thing — "you went quiet, here is how to book"
   * — and neither knows the other exists. A lead who never books gets the
   * invitation on day zero, the chase on day five, and then this nudge a week
   * after that: the same message twice from one business, because two queues
   * each checked only themselves.
   *
   * Checked HERE rather than at enqueue, for the same reason as every other
   * test in this file: the chase may go out after the nudge is queued, and a
   * check at enqueue time would miss exactly that ordering.
   *
   * KEPT AS A FLOOR BESIDE THE GATE (Learning Loop Phase A 5b, OQ-2, deviation
   * S5b-D3 for SA). The gate's claim is now the one dedupe key for the
   * nudge's job, and it refuses the nudge wherever the lead, rebook, win-back
   * or abandoned senders work. This 30-day quiet period is wider than any of
   * those intervals and spans every kind the queue sends (a meeting reminder
   * keeps a rebook nudge back for a month today). Dropping it would send
   * nudges that are not sent today, which this phase must not do, the same
   * reason `CHASE_COOLDOWN_DAYS` stayed beside the invoice claim (W-Q8).
   */
  const since = new Date(Date.now() - CHASE_SUPPRESSES_NUDGE_DAYS * 86_400_000).toISOString();
  const { data: alreadyChased } = await supabaseServer
    .from('lead_responses')
    .select('id, kind')
    .eq('user_id', action.user_id)
    .eq('contact_id', action.contact_id)
    .eq('status', 'sent')
    .gte('created_at', since)
    .limit(1);

  if (alreadyChased && alreadyChased.length > 0) {
    return {
      sent: false,
      reason: `already followed up by the lead-response queue (${alreadyChased[0].kind})`,
    };
  }

  const to = contact.email?.trim();
  if (!to) return { sent: false, reason: 'no email address for this contact' };

  const { subject, html } = generateFollowupNudgeEmail({
    clientName: [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim() || 'there',
    businessName: ctx.businessName,
    serviceName: (action.payload.service_name as string | undefined) ?? null,
    bookingUrl: (action.payload.booking_url as string | undefined) ?? null,
    // Set by the enqueuer from the detector that asked. Decides the opening.
    reason: (action.payload.reason as NudgeReason | undefined) ?? 'unspecified',
    branding: ctx.branding,
    locale: ctx.locale,
    tone: ctx.tone,
  });

  /*
   * MARKETING. "It has been a while since your last visit, would you like to
   * book again" is a solicitation: the recipient did not ask for it, and the
   * only reason it exists is that the business wants the booking. It needs a
   * recorded opt-in, which is what the gate checks.
   *
   * `ownerUserId` was missing here too, so the nudge went out in the platform's
   * name rather than the business's.
   */
  /*
   * THE ONE GATE (Learning Loop Phase A 5b, S-18, J-R7, OQ-2). The job is the
   * detector's (W-Q3): a cold lead, a quiet client, a lapsed one, a checkout
   * left at the payment step. Where a chaser or an agent works that job the
   * advisor is refused `owned_by:<sender>`; where nobody does, it stands in for
   * the owner who approved it, and the claim keeps one message per job per
   * interval across every sender. A row with no detector (queued before the
   * detector was stored) is the lead job, the process's own description.
   */
  const gate = await preSendGate({
    userId: action.user_id,
    jobId: jobForProcess('send_followup_nudge', action.detector_id) ?? 'lead_enquiry',
    entity: { type: 'contact', id: action.contact_id },
    contactId: action.contact_id,
    sender: 'advisor:send_followup_nudge',
    origin: { queue: 'insight_actions', rowId: action.id },
    ...(facts ? { facts } : {}),
  });
  if (gate.defer) return { sent: false, deferred: true, decisionId: gate.decisionId };
  if (!mayProceed(gate)) return { sent: false, skipped: true, reason: refusalReason(gate), decisionId: gate.decisionId };

  const sendResult = await sendEmail({
    kind: 'marketing',
    ownerUserId: action.user_id,
    contactId: action.contact_id,
    to: [to],
    subject,
    html,
  });
  if (!sendResult.sent && isDefiniteRejection(sendResult)) await recordSendFailed(gate, action.user_id);
  return outcomeFromSend(sendResult);
}

async function bookingReminder(action: InsightAction, ctx: Context, facts?: HandlerFacts): Promise<Outcome> {
  if (!action.booking_id) return { sent: false, reason: 'no booking on the action' };

  /*
   * ─────────────────────────────────────────────────────────────────────────
   * STAND DOWN IF THE STANDING REMINDER IS ON.
   *
   * There are two ways a client can be reminded about an appointment, and they
   * are alternatives rather than layers:
   *
   *   the card OFF  this one. It fires only when the no-show or cancellation
   *                 detectors spot a spike, so it is the safety net.
   *   the card ON   every confirmed appointment gets a reminder at the owner's
   *                 chosen lead time, so the spike case is covered already.
   *
   * With both running, a business whose no-shows spiked would send two
   * reminders for the same appointment — the exact collision invoice chasing
   * had, where `chase_invoices_enabled` and `payment_reminder_enabled` both
   * fired on day three.
   *
   * One check per action, no per-booking bookkeeping, and nothing for the
   * owner to do. The card says this in as many words.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const { data: profile } = await supabaseServer
    .from('business_profiles')
    .select('meeting_reminder_enabled')
    .eq('user_id', action.user_id)
    .maybeSingle();

  if ((profile as { meeting_reminder_enabled?: boolean } | null)?.meeting_reminder_enabled) {
    return { sent: false, reason: 'standing meeting reminder covers this booking' };
  }

  const { data: booking } = await schedulingBookingRepository.findById(action.booking_id, action.user_id);
  if (!booking) return { sent: false, reason: 'booking no longer exists' };

  /*
   * And stand down for a booking the standing reminder ALREADY handled.
   *
   * The check above covers the card being on now. This covers the owner having
   * switched it off since: the reminders already queued or sent do not unsend
   * themselves, and a client who got one on Monday must not get a second one
   * from the safety net on Tuesday.
   *
   * The queue row IS the record. A `meeting_reminder` row keyed on this
   * booking means the standing automation has it, whatever state the row is
   * in — pending means it is going out, sent means it went.
   */
  if (
    booking.contact_id &&
    (await leadResponseRepository.hasRowFor(
      action.user_id,
      'meeting_reminder',
      booking.contact_id,
      action.booking_id
    ))
  ) {
    return { sent: false, reason: 'standing meeting reminder already handled this booking' };
  }

  // Reminding somebody about an appointment that was cancelled is worse than
  // not reminding them at all.
  if ((booking.status ?? '').toLowerCase() !== 'confirmed') {
    return { sent: false, reason: `booking is ${booking.status}` };
  }

  /*
   * ── THE MEETING, NOT THE BOOKING'S FIRST HOUR (ClickUp 1gaepaw0wjg) ──────
   *
   * The standing reminder queues per MEETING now, so "already handled this
   * booking" also means a row for any of its meetings. And the hour this names
   * is the booking's next unanswered meeting: a make-up or a package session
   * is not `start_time`, which is how a reminder came to name a day nobody
   * held. No meeting rows, or a failed read: the booking's own time, as before.
   */
  const meetingFacts = await readMeetingsForBookings(supabaseServer, action.user_id, [booking.id]);
  const meetings = meetingsToJudge({ id: booking.id }, meetingFacts);
  const next = meetings
    ? nextUpcomingSlot({ id: booking.id, start_time: booking.start_time ?? null }, meetingFacts, Date.now())
    : null;
  /*
   * Stand down only for THIS meeting (SA S2): the booking id (old rows) or the
   * next meeting's id. A row for a past session must not silence the safety
   * net for the next one. Unreadable: stand down, because this is the check
   * in front of a second reminder (SA S3).
   */
  if (next?.meetingId && booking.contact_id) {
    const covered = await leadResponseRepository.hasRowForAny(
      action.user_id,
      'meeting_reminder',
      booking.contact_id,
      [booking.id, next.meetingId]
    );
    if (!covered.ok) return { sent: false, reason: 'standing meeting reminder could not be checked' };
    if (covered.found) return { sent: false, reason: 'standing meeting reminder already handled this booking' };
  }

  const startsAt = meetings
    ? (next ? new Date(next.start) : null)
    : booking.start_time
      ? new Date(booking.start_time)
      : null;
  if (meetings && !startsAt) return { sent: false, reason: 'appointment has passed' };
  if (!startsAt) return { sent: false, reason: 'booking has no start time' };
  // A reminder for something that has already happened is noise.
  if (startsAt.getTime() < Date.now()) return { sent: false, reason: 'appointment has passed' };

  const contactResult = booking.contact_id
    ? await crmContactRepository.findById(booking.contact_id, action.user_id)
    : { data: null };
  const to = contactResult.data?.email?.trim();
  if (!to) return { sent: false, reason: 'no email address for this booking' };

  const serviceResult = booking.service_id
    ? await schedulingServiceRepository.findById(booking.service_id, action.user_id)
    : { data: null };

  const { subject, html } = generateBookingReminderEmail({
    clientName:
      [contactResult.data?.first_name, contactResult.data?.last_name].filter(Boolean).join(' ').trim() || 'there',
    businessName: ctx.businessName,
    serviceName: serviceResult.data?.service_name ?? 'appointment',
    startsAt,
    timezone: booking.timezone ?? 'UTC',
    manageUrl: (action.payload.manage_url as string | undefined) ?? null,
    branding: ctx.branding,
    locale: ctx.locale,
    tone: ctx.tone,
  });

  /*
   * THE ONE GATE (Learning Loop Phase A 5b, S-19). A booking the standing
   * reminder (`remind_about_meeting`) covers is refused `owned_by:` it; with
   * nobody automatic on the job the advisor stands in for the owner. The job
   * is once per booking, so a second reminder for the same booking from any
   * sender is refused `duplicate_within:booking_reminder`.
   */
  const gate = await preSendGate({
    userId: action.user_id,
    jobId: 'booking_reminder',
    /* The same claim the standing reminder makes for this meeting
       (`meetingGateKey`, SA S2), so the two stay exclusive per appointment.
       A booking with no meeting rows keeps the booking, as before. */
    entity: { type: 'booking', id: next?.meetingId ? meetingGateKey(next.meetingId) : action.booking_id },
    contactId: booking.contact_id ?? null,
    sender: 'advisor:send_reminder_sequence',
    origin: { queue: 'insight_actions', rowId: action.id },
    ...(facts ? { facts } : {}),
  });
  if (gate.defer) return { sent: false, deferred: true, decisionId: gate.decisionId };
  if (!mayProceed(gate)) return { sent: false, skipped: true, reason: refusalReason(gate), decisionId: gate.decisionId };

  // A reminder about an appointment the recipient booked themselves.
  const sendResult = await sendEmail({
    kind: 'transactional',
    to: [to],
    subject,
    html,
    ownerUserId: action.user_id,
  });
  if (!sendResult.sent && isDefiniteRejection(sendResult)) await recordSendFailed(gate, action.user_id);
  return outcomeFromSend(sendResult);
}
