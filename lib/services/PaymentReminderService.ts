/**
 * Payment Reminder Service
 *
 * Handles payment reminders for invoices and installments.
 * This service:
 * 1. Schedules reminders based on due dates
 * 2. Sends reminders via configured channels (email, SMS, in-app)
 * 3. Tracks reminder history
 * 4. Emits events for AI kernel consumption
 *
 * Reminders work with the automation engine and can be triggered
 * by events or scheduled directly.
 */

import { SupabaseClient } from '@supabase/supabase-js';
import { platformOrigin } from '@/lib/utils/origins';
import { invoicePayLink } from '@/lib/payments/invoicePayLink';
import { MIN_HOURS_BETWEEN_REMINDERS } from '@/lib/payments/overdueMilestones';
import {
  DEFAULT_DAYS_BEFORE_DUE,
  DEFAULT_OVERDUE_DAYS,
  overdueMilestoneToChase,
  reminderTiming,
  type ReminderTimingVerdict,
} from '@/lib/payments/reminderSchedule';
import { createLogger } from '@/lib/logger';
import { emitPaymentEvent, PaymentProcessorType } from '@/lib/services/PaymentEventService';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import { PaymentReminderRepository } from '@/lib/repositories/PaymentReminderRepository';
import { safeTimezone, businessDateKey, businessClock, businessInstant, shiftBusinessDateKey } from '@/lib/scheduling/businessTime';
import { sendEmail } from '@/lib/notifications/emailTransport';
import { generateChaseInvoiceEmail } from '@/lib/email/templates/insight-actions';
import { resolveEmailBranding } from '@/lib/email/branding';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { getBusinessLocale } from '@/lib/services/BookingEmailService';
import { isServiceDateInvoice, waitsForItsSession } from '@/lib/payments/invoiceTerms';
import { isPlanStopped } from '@/lib/payments/planStatus';
// The two shared rules for "this money has moved". Both read the ledger fields
// rather than `status`, which is a projection and lags behind a refund.
import { isSettledInvoice, hasBeenRefunded } from '@/lib/payments/invoiceSettlement';
import { stripeConnectRepository, paymentInvoiceRepository } from '@/lib/repositories/PaymentRepository';
import { schedulingBookingRepository, schedulingServiceRepository } from '@/lib/repositories/SchedulingRepository';
import { paymentPlanRepository } from '@/lib/repositories/PaymentPlanRepository';
import { isCardPlanService } from '@/lib/payments/cardPlan';
import { PLAN_ENDED_UNCLEAR } from '@/lib/payments/planEndedAtStripe';
import {
  preSendGate,
  mayProceed,
  refusalReason,
  recordSendFailed,
  isDefiniteRejection,
  type GateDecision,
} from '@/lib/business-os/jobs/preSendGate';
import { createHandlerFactsCache } from '@/lib/business-os/jobs/loadHandlerFacts';
import type { HandlerFacts } from '@/lib/business-os/jobs/whoHandles';
import type { GateSender } from '@/lib/business-os/jobs/jobs';

const logger = createLogger({ service: 'PaymentReminderService' });

/** PostgREST's "no row" on `.single()`: a miss, not a failed read. */
function isNoRowError(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'PGRST116';
}

// Durable-queue drain constants (Q1). Lease > the reminders cron's maxDuration (60s).
const LEASE_SECONDS = 90;
const MAX_ATTEMPTS = 5;

/**
 * How long a reminder waits when the pre-send gate could not tell who handles
 * the invoice (Learning Loop Phase A, J-R5 send half). Not an attempt: the
 * deferral gives the claim's attempt back (SA SR-11), so this only spaces the
 * retries. The cron runs hourly, so the next run picks it up.
 */
const GATE_DEFER_MS = 15 * 60_000;

/**
 * The hours, in the BUSINESS's timezone, when a chasing email may be sent.
 *
 * 08:00 to 20:00. Chasing somebody for money at four in the morning is worse
 * than chasing them a few hours late, and until the cron moved to hourly this
 * was enforced by running the job once a day — see `sendableAt`.
 */
const REMINDER_WINDOW_OPENS_AT = 8;
const REMINDER_WINDOW_CLOSES_AT = 20;

// ==================== TYPES ====================

export type ReminderType = 'upcoming_due' | 'due_today' | 'overdue' | 'retry_failed' | 'payment_received';
export type ReminderChannel = 'email' | 'sms' | 'in_app';
// 'processing' = claimed/in-flight (durable-queue claim pattern). 'sent'/'failed'/'cancelled' terminal.
// 'skipped' (Learning Loop Phase A slice 5a): terminal, the pre-send gate stopped it because another
// sender owns the invoice or the same chase already went out inside the interval. No CHECK on the
// column, so no DDL (the 20261145 pre-check proves it). The admin queue page already labels it.
export type ReminderStatus = 'pending' | 'processing' | 'sent' | 'failed' | 'cancelled' | 'skipped';

export interface PaymentReminder {
  id: string;
  user_id: string;
  invoice_id: string | null;
  installment_id: string | null;
  contact_id: string;
  reminder_type: ReminderType;
  scheduled_at: string;
  sent_at: string | null;
  channel: ReminderChannel;
  template_id: string | null;
  status: ReminderStatus;
  metadata: Record<string, unknown>;
  error_message: string | null;
  created_at: string;
  /** Bumped by the claim RPC (2026-08-14). Read when a deferral gives one back (SR-11). */
  attempts?: number;
  // NOTE: `payment_reminders` has no `updated_at` column (M5) — do not add one.
}

export interface ReminderConfig {
  /**
   * SUPERSEDED FOR PERMISSION. `business_profiles.payment_reminder_enabled`.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * It used to gate everything sent BEFORE the due date, and it defaults to
   * TRUE with no UI anywhere — so a business that had agreed to nothing was
   * emailing its clients "due in three days" and "due today" for every invoice
   * raised. Only the past-due half ever asked.
   *
   * `chaseOverdue` is the one switch now, for every reminder type. This field
   * is still read and still written (`updateUserReminderConfig` persists it,
   * and the day lists live beside it on the same row), so nothing that sets it
   * breaks — it simply no longer decides whether a client hears from us.
   *
   * Left in place rather than dropped: removing the column would take the day
   * lists with it, and a migration is not needed to stop reading a boolean.
   * ─────────────────────────────────────────────────────────────────────────
   */
  enabled: boolean;
  daysBefore: number[]; // Days before due date to send reminders
  overdueDays: number[]; // Days after due date to send overdue reminders
  channels: ReminderChannel[];
  defaultChannel: ReminderChannel;

  /**
   * May we write to this business's clients about money they owe?
   *
   * ─────────────────────────────────────────────────────────────────────────
   * `business_profiles.chase_invoices_enabled` — the answer the owner gave the
   * advisor's "Chase unpaid invoices" card, and THE ONLY SWITCH on anything an
   * invoice says to a client.
   *
   * IT USED TO GOVERN THE PAST-DUE HALF ONLY. The reasoning was that a reminder
   * sent BEFORE the due date is a courtesy — here is what is coming, on this
   * day — while one sent after it says you are late, and only the second is
   * written in the owner's name about a debt.
   *
   * That distinction does not survive contact with the other switch, which
   * defaults to TRUE and has no UI. "Needs no permission" became "nobody was
   * ever asked", and the courtesy went out in the owner's name and under the
   * owner's branding exactly like the chase. One umbrella now: this schedule
   * through day 7, the `chase_overdue_invoices` agent for the tail, both behind
   * this one answer.
   *
   * WHY THE SWITCH MOVED HERE
   *
   * There were two invoice chasers with two unrelated switches. This service
   * sent on days 1, 3 and 7 past due (the schedule then) and asked nobody; the advisor's own sweep
   * sent once at 72 hours past due, gated on this column. They collided exactly
   * on day three — same invoice, same client, two emails, neither path aware of
   * the other, because they dedupe in different tables.
   *
   * The advisor's send was withdrawn and its switch given to this schedule, so
   * the card's promise and what actually happens are the same thing. See
   * `OperationalAutomation.carriedOutBy`.
   * ─────────────────────────────────────────────────────────────────────────
   */
  chaseOverdue: boolean;
}

export interface ScheduleReminderParams {
  invoiceId?: string;
  installmentId?: string;
  contactId: string;
  reminderType: ReminderType;
  scheduledAt: string;
  channel?: ReminderChannel;
  templateId?: string;
  metadata?: Record<string, unknown>;
}

export interface SendReminderParams {
  invoiceId?: string;
  installmentId?: string;
  contactId: string;
  channel: ReminderChannel;
  templateId?: string;
  includePaymentLink?: boolean;
  metadata?: Record<string, unknown>;
  /** Who is sending, for the pre-send gate. Required, no default (SA OQ-12). */
  sender: GateSender;
  /**
   * The row's reminder type. Defaults to `upcoming_due`, as before. The
   * held-sends release (slice 7) passes the HELD row's own type, so an
   * overdue reminder released by the owner is recorded as the overdue
   * reminder it is (the cooldowns read `overdue` rows).
   */
  reminderType?: ReminderType;
}

export interface PaymentReminderServiceResult<T> {
  data: T | null;
  error: Error | null;
}

// Default config
/*
 * The least time between two reminders about the SAME invoice now lives in
 * `overdueMilestones` as `MIN_HOURS_BETWEEN_REMINDERS`, beside the milestones
 * it has to agree with. At 72 hours here it was wider than the then column
 * schedule `{1,3,7}` and silently dropped the day-3 step; the Needs-you card
 * reads the same number to tell whether the next step will really go out.
 */

const DEFAULT_REMINDER_CONFIG: ReminderConfig = {
  enabled: true,
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * ONE COURTESY BEFORE, THEN WIDENING INTERVALS AFTER.
   *
   * Was `[3, 1]` before and `[1, 3, 7]` after. Combined with the due-day
   * reminder that produced five or six emails for one invoice, THREE OF THEM
   * ON CONSECUTIVE MORNINGS: day -1, day 0, day +1. Each was a different
   * reminder, correctly scheduled, and every guard passed — the 24-hour floor
   * was scoped per reminder TYPE, so none of the three could see the others.
   *
   * To the client it read as daily chasing over ₪300, which is how an owner
   * loses a client they were owed money by.
   *
   * The shape every invoicing tool converges on is sparse and widening: at most
   * one courtesy before the date, then intervals that grow. Xero defaults to
   * 7/14/21 after due with nothing before; Stripe and FreshBooks offer a single
   * pre-due nudge; QuickBooks caps the whole thing at three.
   *
   * So: one reminder three days out, the due-day note, then 3 and 7 days past
   * due, and the chaser stops; the collection agent takes over from day 8
   * (owner decision 2026-12-09). Four touches over ten days, never two inside
   * three, and the pre-send gate keeps any two invoice emails to one client
   * three calendar days apart whichever sender wrote them.
   *
   * THIS WAS ONLY EVER A FALLBACK. `getUserReminderConfig` reads the profile's
   * own columns first, and every profile carried the COLUMN defaults `{3,1}`
   * and `{1,3,7}`, so the paragraph above described a schedule no client was
   * on. Both lists now come from `lib/payments/reminderSchedule.ts`, and
   * migration 20261157 puts the same lists in the columns.
   * ───────────────────────────────────────────────────────────────────────────
   */
  daysBefore: DEFAULT_DAYS_BEFORE_DUE,
  overdueDays: DEFAULT_OVERDUE_DAYS,
  channels: ['email'],
  defaultChannel: 'email',
  /*
   * Off when the profile cannot be read.
   *
   * Every other default here is generous because the cost of guessing wrong is
   * a reminder somebody did not need. The cost of guessing wrong on this one is
   * writing to a stranger's client about a debt without the owner having agreed
   * — so this default is the one that does nothing.
   */
  chaseOverdue: false
};

// ==================== SERVICE ====================

/**
 * Whole days a date-only due date is past, on the business's own calendar.
 *
 * Both sides are calendar dates ("2026-09-24"), so this is plain date
 * arithmetic with no zone left in it. The previous form subtracted a UTC
 * midnight from `Date.now()`, which mixed an instant with a date and drifted
 * by the business's offset — enough to move a reminder a whole day for
 * anywhere far from UTC, and to fire the wrong entry in `overdueDays`.
 *
 * Returns 0 or less when the due date has not passed where the business is.
 */
/*
 * The hours, WHERE THE BUSINESS IS, during which a client may be chased.
 *
 * This cron used to run once a day at 08:00 UTC and send to everyone at that
 * instant, so the hour a client was chased at was an accident of where the
 * business happened to be: 01:00 in Los Angeles, 21:00 in Auckland. It now
 * wakes hourly and each business is served during its own morning.
 */
const SEND_WINDOW_START = 8;
const SEND_WINDOW_END = 11;

export function overdueCalendarDays(dueDate: string, businessTodayKey: string): number {
  const asUtc = (key: string) => {
    const [y, m, d] = key.slice(0, 10).split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((asUtc(businessTodayKey) - asUtc(dueDate)) / (24 * 60 * 60 * 1000));
}

/*
 * Moved out of the class body, where it had been placed: a plain `function`
 * declaration is not valid between two class members, so the whole module
 * failed to parse and every suite that imports it went red. Module scope is
 * where it belongs anyway — it touches no instance state.
 */
/**
 * Where the client can go to settle this.
 *
 * The PORTAL where the invoice has a booking behind it — the client can see
 * the appointment they are being chased for — and the invoice's own page where
 * it does not, which shows the amount, the due date and whatever manual
 * payment instructions the business set. Null only when there is no origin or
 * no invoice, and the template then renders no button rather than a dead one.
 *
 * It preferred `stripe_hosted_invoice_url`, on the reasoning that Stripe's
 * page "can actually take the money". Both of ours take it now, in the
 * business's own frame, so that preference only cost the frame.
 */
async function payLinkFor(
  entityDetails: Record<string, unknown>,
  userId: string
): Promise<string | null> {
  const appUrl = platformOrigin();
  const invoiceId = entityDetails.invoiceId as string | undefined;
  if (!appUrl || !invoiceId) return null;

  return invoicePayLink({
    invoiceId,
    bookingId: (entityDetails.bookingId as string | null) ?? null,
    userId,
    baseUrl: appUrl,
  });
}

/**
 * How many rows one pass of the overdue scan reads.
 *
 * Named rather than written twice as `100`, because the number is also the
 * threshold the truncation warning compares against: a page that comes back
 * exactly this full means rows were left unread. Two literals would drift and
 * the warning would quietly stop firing.
 *
 * Platform-wide, not per owner. It is a backstop against one pathological
 * account eating a run, NOT a sizing decision -- and with the warning above it,
 * a platform that outgrows it says so instead of chasing an arbitrary subset
 * for ever.
 */
const OVERDUE_SCAN_PAGE = 100;

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE STATEMENT PER CLIENT PER DAY, WHATEVER THEY OWE
 *
 * `findRecentByContact` already carries the reasoning, written for the agent
 * chaser: "The client does not experience three debts. They experience three
 * emails in one minute from a business they already owe money to." The rule was
 * applied to the agent and never to this cron, which went on deduping per item.
 *
 * Measured on a live account, 26 November 2026: one client, six late ₪400
 * instalments all due 19 November, six emails between 13:40:10 and 13:40:13.
 * Each one correctly deduped against its own instalment; none able to see the
 * other five.
 *
 * A DAY, not the agent's seven. The deterministic chaser's milestones are
 * `config.overdueDays` (3 and 7 by default since 2026-12-09), and a seven-day client floor would
 * swallow the day-3 and day-7 statements it exists to send. A day collapses one
 * run into one email and leaves the milestones intact.
 *
 * Consolidation needs no grouping step. Keyed on the contact, the first late
 * item sends and the rest of that client's items no-op — the same mechanism the
 * agent path relies on.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/* Since 2026-12-09 used only by the same-debt-under-two-names check; the
   per-client spacing is the pre-send gate's (3 calendar days, atomic). */
const CLIENT_STATEMENT_FLOOR_MS = 24 * 60 * 60 * 1000;

/**
 * How old an invoice must be before it may be chased for being late.
 *
 * A stage billed after its own due date is born overdue: on the account above,
 * INV-00062 was created at 14:40:06 with a due date of 19 November and chased
 * at 14:40:12. Six seconds. The client received the invoice and the demand for
 * it together, which reads as incompetence whatever the dedupe does, and is
 * wrong independently of it: the invoice IS the first request for the money, so
 * nothing is owed-and-ignored until it has been sitting for a day.
 */
const INVOICE_CHASE_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Which reminder states occupy a slot in the client's inbox.
 *
 * `pending` counts: it is this cron's own evidence that it already scheduled
 * one, and it is what makes the two passes below see each other inside a single
 * run. `cancelled` does not — the owner called it off — and nor does `failed`,
 * which never arrived.
 */
const INBOX_STATUSES = ['pending', 'processing', 'sent'] as const;

export class PaymentReminderService {
  private supabase: SupabaseClient;
  private reminderRepo: PaymentReminderRepository;

  constructor(supabaseClient: SupabaseClient) {
    this.supabase = supabaseClient;
    this.reminderRepo = new PaymentReminderRepository(supabaseClient);
  }

  // ==================== SCHEDULING ====================

  /**
   * Schedule a payment reminder
   */
  async scheduleReminder(
    userId: string,
    params: ScheduleReminderParams
  ): Promise<PaymentReminderServiceResult<PaymentReminder>> {
    try {
      const config = await this.getUserReminderConfig(userId);

      /*
       * ───────────────────────────────────────────────────────────────────────
       * ONE SWITCH FOR EVERYTHING AN INVOICE SAYS TO A CLIENT.
       *
       * This split by which side of the due date the reminder fell on:
       * `chase_invoices_enabled` after it, `payment_reminder_enabled` before.
       * Each gated the thing the owner had been shown, which sounds right and
       * was not, because the second switch DEFAULTS TO TRUE AND HAS NO UI
       * ANYWHERE.
       *
       * So an owner who had agreed to nothing was already writing to their
       * clients: "due in three days", then "due today", for every invoice
       * raised, in their name and under their branding. Only the past-due half
       * ever asked. The registry these cards belong to states the principle
       * that was being broken outright — "writing to their client on their
       * behalf is an act performed in their name, and consent to that has to be
       * given rather than assumed. An owner who discovers the platform has been
       * emailing their clients is an owner who leaves."
       *
       * One umbrella now, two mechanisms under it: this schedule through day 7,
       * and the `chase_overdue_invoices` agent for the tail from day 8. Both
       * answer here, and nothing about an invoice reaches a client otherwise.
       *
       * The consequence is deliberate and worth naming: a business with the
       * card off stops sending the pre-due reminders it sends today. That is
       * the point. It never agreed to them.
       * ───────────────────────────────────────────────────────────────────────
       */
      if (!config.chaseOverdue) {
        return {
          data: null,
          error: new Error('Chasing unpaid invoices has not been turned on')
        };
      }

      /*
       * ───────────────────────────────────────────────────────────────────────
       * NEVER TWO REMINDERS FOR ONE INVOICE INSIDE THE FLOOR.
       *
       * The schedules are three separate lists answering to two switches, and
       * none of them could see the others: `payment_reminder_days_before`,
       * the due-day note, and `payment_overdue_reminder_days`. Day -1, day 0
       * and day +1 are all legitimate entries in their own list and all three
       * fired, three mornings running, at the same client.
       *
       * Checked HERE because this is the one function every reminder passes
       * through — the pre-due burst written when an invoice is raised, and the
       * overdue cron hours before it sends. A floor in either one alone would
       * leave the other free to land beside it.
       *
       * This also fixes accounts whose stored day lists are already tight,
       * without rewriting a preference the owner may have set deliberately: the
       * list stays as it is and the entries that would crowd simply do not get
       * scheduled.
       * ───────────────────────────────────────────────────────────────────────
       */
      if (params.invoiceId) {
        const at = new Date(params.scheduledAt).getTime();
        const floor = MIN_HOURS_BETWEEN_REMINDERS * 3_600_000;

        const { data: crowding, error: crowdingError } = await this.reminderRepo
          .findScheduledNearInvoice(
            params.invoiceId,
            new Date(at - floor + 1).toISOString(),
            new Date(at + floor - 1).toISOString()
          );

        /*
         * An unreadable check does NOT block the send. The cost of guessing
         * wrong here is one reminder too many; the cost the other way is an
         * invoice silently never chased, which is money.
         */
        if (crowdingError) {
          logger.warn(
            { err: crowdingError, userId, invoiceId: params.invoiceId },
            'Could not check reminder spacing; scheduling anyway'
          );
        } else if ((crowding ?? []).length > 0) {
          logger.info(
            {
              userId,
              invoiceId: params.invoiceId,
              reminderType: params.reminderType,
              scheduledAt: params.scheduledAt,
              nearest: crowding![0].scheduled_at,
              floorHours: MIN_HOURS_BETWEEN_REMINDERS,
            },
            'Skipped a reminder that would crowd another for the same invoice'
          );
          return {
            data: null,
            error: new Error('Another reminder for this invoice lands too close to this one'),
          };
        }
      }

      logger.info({
        userId,
        contactId: params.contactId,
        reminderType: params.reminderType,
        scheduledAt: params.scheduledAt
      }, 'Scheduling payment reminder');

      const channel = params.channel || config.defaultChannel;

      const { data, error } = await this.reminderRepo.create({
        user_id: userId,
        invoice_id: params.invoiceId || null,
        installment_id: params.installmentId || null,
        contact_id: params.contactId,
        reminder_type: params.reminderType,
        // Held to sending hours rather than sent whenever the scan noticed. See
        // `sendableAt` — this is the rule the daily cron used to stand in for.
        scheduled_at: await this.sendableAt(new Date(params.scheduledAt), userId),
        channel,
        template_id: params.templateId || null,
        status: 'pending',
        metadata: params.metadata || {}
      });

      if (error) throw error;

      // Emit event
      await emitPaymentEvent(userId, {
        eventType: 'reminder.scheduled',
        entityType: 'reminder',
        entityId: data!.id,
        contactId: params.contactId,
        metadata: {
          reminderType: params.reminderType,
          scheduledAt: params.scheduledAt,
          channel,
          invoiceId: params.invoiceId,
          installmentId: params.installmentId
        }
      });

      logger.info({ reminderId: data!.id }, 'Reminder scheduled');
      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, userId, params }, 'Failed to schedule reminder');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Schedule reminders for an invoice based on due date
   */
  async scheduleInvoiceReminders(
    userId: string,
    invoiceId: string,
    contactId: string,
    dueDate: string
  ): Promise<PaymentReminderServiceResult<PaymentReminder[]>> {
    try {
      const config = await this.getUserReminderConfig(userId);
      /* The same single switch — see `scheduleReminder` for why the pre-due
         half no longer has one of its own. Checked here as well as there so a
         declined business costs no round trips building a schedule that
         `scheduleReminder` would refuse one row at a time. */
      if (!config.chaseOverdue) {
        return { data: [], error: null };
      }

      const reminders: PaymentReminder[] = [];

      // Schedule "days before" reminders
      for (const daysBefore of config.daysBefore) {
        /*
         * N days before the due date, at the start of the business's send
         * window — not midnight UTC, which is where `setDate` on a DATE-derived
         * value landed it and which is the previous afternoon or the same
         * lunchtime depending on the business.
         */
        const reminderDate = businessInstant(
          shiftBusinessDateKey(dueDate.slice(0, 10), -daysBefore),
          `${String(SEND_WINDOW_START).padStart(2, '0')}:00`,
          await this.businessZone(userId)
        );

        // Only schedule if in the future
        if (reminderDate > new Date()) {
          const result = await this.scheduleReminder(userId, {
            invoiceId,
            contactId,
            reminderType: 'upcoming_due',
            scheduledAt: reminderDate.toISOString(),
            channel: config.defaultChannel,
            metadata: { daysBefore }
          });

          if (result.data) {
            reminders.push(result.data);
          }
        }
      }

      /*
       * The "due today" reminder, at the start of the business's morning
       * rather than at midnight UTC — which for a business behind UTC is the
       * evening BEFORE the invoice is due.
       */
      const dueDayAt = businessInstant(
        dueDate.slice(0, 10),
        `${String(SEND_WINDOW_START).padStart(2, '0')}:00`,
        await this.businessZone(userId)
      );
      if (dueDayAt > new Date()) {
        const result = await this.scheduleReminder(userId, {
          invoiceId,
          contactId,
          reminderType: 'due_today',
          scheduledAt: dueDayAt.toISOString(),
          channel: config.defaultChannel
        });

        if (result.data) {
          reminders.push(result.data);
        }
      }

      logger.info({
        invoiceId,
        remindersScheduled: reminders.length
      }, 'Invoice reminders scheduled');

      return { data: reminders, error: null };
    } catch (error) {
      logger.error({ err: error, userId, invoiceId }, 'Failed to schedule invoice reminders');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Schedule reminders for an installment
   */
  async scheduleInstallmentReminders(
    userId: string,
    installmentId: string,
    contactId: string,
    dueDate: string
  ): Promise<PaymentReminderServiceResult<PaymentReminder[]>> {
    try {
      const config = await this.getUserReminderConfig(userId);
      /* The same single switch — see `scheduleReminder` for why the pre-due
         half no longer has one of its own. Checked here as well as there so a
         declined business costs no round trips building a schedule that
         `scheduleReminder` would refuse one row at a time. */
      if (!config.chaseOverdue) {
        return { data: [], error: null };
      }

      const reminders: PaymentReminder[] = [];

      // Schedule "days before" reminders
      for (const daysBefore of config.daysBefore) {
        /*
         * N days before the due date, at the start of the business's send
         * window — not midnight UTC, which is where `setDate` on a DATE-derived
         * value landed it and which is the previous afternoon or the same
         * lunchtime depending on the business.
         */
        const reminderDate = businessInstant(
          shiftBusinessDateKey(dueDate.slice(0, 10), -daysBefore),
          `${String(SEND_WINDOW_START).padStart(2, '0')}:00`,
          await this.businessZone(userId)
        );

        if (reminderDate > new Date()) {
          const result = await this.scheduleReminder(userId, {
            installmentId,
            contactId,
            reminderType: 'upcoming_due',
            scheduledAt: reminderDate.toISOString(),
            channel: config.defaultChannel,
            metadata: { daysBefore }
          });

          if (result.data) {
            reminders.push(result.data);
          }
        }
      }

      logger.info({
        installmentId,
        remindersScheduled: reminders.length
      }, 'Installment reminders scheduled');

      return { data: reminders, error: null };
    } catch (error) {
      logger.error({ err: error, userId, installmentId }, 'Failed to schedule installment reminders');
      return { data: null, error: error as Error };
    }
  }

  // ==================== SENDING ====================

  /**
   * Send a payment reminder immediately
   */
  async sendReminder(
    userId: string,
    params: SendReminderParams
  ): Promise<PaymentReminderServiceResult<{
    sent: boolean;
    reminderId: string;
    skipped?: boolean;
    held?: boolean;
    /** May have gone: the held-sends release never re-offers it (slice 7, CR7-1). */
    unconfirmed?: boolean;
    /** Still owed, but not this reminder's day (the timing check). Comes with `skipped`. */
    notYet?: boolean;
  }>> {
    try {
      logger.info({
        userId,
        contactId: params.contactId,
        channel: params.channel
      }, 'Sending payment reminder');

      // Create the reminder record (ad-hoc callers get their own row).
      const { data: reminder, error: createError } = await this.reminderRepo.create({
        user_id: userId,
        invoice_id: params.invoiceId || null,
        installment_id: params.installmentId || null,
        contact_id: params.contactId,
        reminder_type: params.reminderType ?? 'upcoming_due',
        scheduled_at: await this.sendableAt(new Date(), userId),
        channel: params.channel,
        template_id: params.templateId || null,
        status: 'pending',
        metadata: {
          ...params.metadata,
          includePaymentLink: params.includePaymentLink ?? true
        }
      });

      if (createError || !reminder) throw (createError ?? new Error('Failed to create reminder'));

      // Dispatch on the created row (shared with the cron drain).
      const { sent, errorMessage, skipped, gate, unconfirmed, notYet } = await this.dispatchReminderRow(reminder, params.sender);

      /*
       * The pre-send gate stopped it (Learning Loop Phase A 5a). A deferral is
       * left `pending` as created, so the drain tries it again; a refusal is
       * terminal `skipped` with the decision's reason.
       */
      if (gate && !mayProceed(gate)) {
        if (!gate.defer) {
          await this.reminderRepo.markSkipped(reminder.id, userId, refusalReason(gate), gate.decisionId);
        }
        return {
          data: { sent: false, reminderId: reminder.id, skipped: true, ...(gate.verdict === 'hold' ? { held: true } : {}) },
          error: null,
        };
      }

      // Update reminder status (B1: user-scoped in the repo; B2: no phantom updated_at).
      // M3: non-fatal — the reminder was already dispatched, so a failed status write
      // must log-and-continue, never abort the send flow.
      //
      // `cancelled`, not `failed`, when the thing it was chasing got settled:
      // nothing went wrong, and a queue full of "failed" rows that were simply
      // no longer needed hides the ones that actually broke.
      const { error: statusError } = await this.reminderRepo.updateStatus(reminder.id, userId, {
        status: sent ? 'sent' : skipped ? 'cancelled' : 'failed',
        sent_at: sent ? new Date().toISOString() : null,
        error_message: errorMessage
      });
      if (statusError) {
        logger.error(
          { err: statusError, reminderId: reminder.id },
          'Failed to persist reminder status (non-fatal — reminder already dispatched)'
        );
      }

      // Emit event. A skipped reminder is not a failure and is not reported as one.
      await emitPaymentEvent(userId, {
        eventType: sent ? 'reminder.sent' : skipped ? 'reminder.cancelled' : 'reminder.failed',
        entityType: 'reminder',
        entityId: reminder.id,
        contactId: params.contactId,
        metadata: {
          channel: params.channel,
          invoiceId: params.invoiceId,
          installmentId: params.installmentId,
          error: errorMessage
        }
      });

      return {
        /* `skipped`: nothing was owed any more, or nothing to do; not a failure
           (the held-sends release reads it as "no longer open", slice 7). */
        data: {
          sent,
          reminderId: reminder.id,
          ...(!sent && skipped ? { skipped: true } : {}),
          ...(!sent && skipped && notYet ? { notYet: true } : {}),
          ...(!sent && !skipped && unconfirmed ? { unconfirmed: true } : {}),
        },
        error: null
      };
    } catch (error) {
      logger.error({ err: error, userId, params }, 'Failed to send reminder');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Dispatch a single reminder ROW: resolve the contact, build entity details, and
   * send on the row's channel. Returns the outcome WITHOUT mutating the row — the
   * caller persists status. Shared by `sendReminder` (ad-hoc) and the cron drain
   * (`processDueReminders`), which operates on a claimed row.
   */
  private async dispatchReminderRow(
    reminder: PaymentReminder,
    /*
     * Who is sending, for the one pre-send gate (Learning Loop Phase A 5a, SA
     * OQ-12). Required, no default: the cron drain is `chaser:chase_invoices`.
     */
    sender: GateSender,
    /** One facts load per user per run (`createHandlerFactsCache`); loaded per row when absent. */
    factsFor?: (userId: string) => Promise<HandlerFacts>
  ): Promise<{
    sent: boolean;
    errorMessage: string | null;
    skipped?: boolean;
    gate?: GateDecision;
    /** The channel was asked and gave no definite answer: it may have gone (slice 7, CR7-1). */
    unconfirmed?: boolean;
    /**
     * Too early for the CURRENT due date: the instant (ISO) it belongs at.
     * Always with `skipped: true`. The drain moves the claimed row there; the
     * ad-hoc send closes its own row instead.
     */
    rescheduleTo?: string;
    /**
     * Refused by the timing check (`reminderTiming`): the invoice is still
     * owed, it is simply not this reminder's day. Distinct from a settled
     * skip, so the held-sends release can tell the owner "not yet" rather
     * than "paid" (SA item c).
     */
    notYet?: boolean;
  }> {
    const userId = reminder.user_id;

    // Get contact info (user-scoped via the repository)
    const { data: contact } = await crmContactRepository.findById(reminder.contact_id, userId);
    if (!contact) {
      return { sent: false, errorMessage: 'Contact not found' };
    }

    // Get invoice/installment details
    let entityDetails: Record<string, unknown> = {};

    if (reminder.invoice_id) {
      const { data: invoice } = await this.supabase
        .from('payment_invoices')
        .select('*')
        .eq('id', reminder.invoice_id)
        .eq('user_id', userId)
        .single();

      if (invoice) {
        /*
         * Nothing is owed, so nothing is chased.
         *
         * A reminder is scheduled when the invoice is raised and dispatched days
         * later; whether it should still go out is a question about the invoice
         * NOW, not about the row that was written then. This was reading
         * `invoice.status` into the email and never looking at it, so a client
         * who had already paid was told their invoice was due today — the kind
         * of message that makes a business look like it is not keeping books.
         *
         * Checked here rather than only at scheduling time, because this is the
         * single point every reminder passes through. `cancelInvoiceReminders`
         * exists for the tidy path, but a reminder row can always outlive it —
         * a missed webhook, a payment taken by hand, a refund — and this guard
         * holds in all of those.
         */
        /*
         * THE MONEY, NOT THE STATUS.
         *
         * ─────────────────────────────────────────────────────────────────────
         * This listed the four settled STATUSES, and status is a projection —
         * `20260828d_invoice_refund_state.sql` says `refund_status` is the
         * field to read. An invoice refunded without first being marked paid
         * keeps `sent`, so it passed this guard and was chased.
         *
         * INV-00011 is the case, and it got through twice: `due_today` on
         * 30 Sep and `overdue` on 1 Oct, both after it was paid on the 29th and
         * refunded the same evening. ₪300 the client had already paid and been
         * given back, asked for twice, with a Stripe link reading PAID.
         *
         * The comment above already named a refund as the reason this guard has
         * to exist. It just asked the wrong field.
         *
         * `isSettledInvoice` carries the paid half — status OR `paid_at`,
         * because a webhook can stamp the date before the transition lands —
         * and `hasBeenRefunded` the refunded half, reading `refund_status` and
         * `refunded_amount` rather than the projection.
         * ─────────────────────────────────────────────────────────────────────
         */
        const settled =
          isSettledInvoice(invoice) ||
          hasBeenRefunded(invoice) ||
          ['cancelled', 'void'].includes(invoice.status);

        if (settled) {
          logger.info(
            {
              reminderId: reminder.id,
              invoiceId: invoice.id,
              status: invoice.status,
              paidAt: invoice.paid_at,
              refundStatus: invoice.refund_status,
            },
            'Skipping reminder: the invoice is no longer outstanding'
          );
          return { sent: false, errorMessage: null, skipped: true };
        }

        entityDetails = {
          type: 'invoice',
          invoiceNumber: invoice.invoice_number,
          amount: invoice.amount,
          currency: invoice.currency,
          dueDate: invoice.due_date,
          status: invoice.status,
          // Carried so the sender can offer a way to pay rather than only a
          // request for money. The BOOKING, not Stripe's hosted page:
          // `payLinkFor` turns these two into one of our own surfaces.
          bookingId: invoice.booking_id ?? null,
          invoiceId: invoice.id,
          clientName: invoice.client_name ?? null,
        };
      }
    } else if (reminder.installment_id) {
      const { data: installment } = await this.supabase
        .from('payment_plan_installments')
        .select('*')
        .eq('id', reminder.installment_id)
        .eq('user_id', userId)
        .single();

      if (installment) {
        // Same question, same answer: a period already collected is not chased.
        /*
         * `'billed'` belongs here, and its absence was a live hole.
         *
         * It is the status `PaymentStageBillingService` writes when a stage has
         * been invoiced. Without it a stage with a REAL invoice could still be
         * chased down this branch — which carries no invoice number and no pay
         * link — so the client got a blank-numbered dunning email about a bill
         * they had already received properly.
         */
        if (['paid', 'cancelled', 'refunded', 'billed'].includes(installment.status)) {
          logger.info(
            { reminderId: reminder.id, installmentId: installment.id, status: installment.status },
            'Skipping reminder: the installment is no longer outstanding'
          );
          return { sent: false, errorMessage: null, skipped: true };
        }

        entityDetails = {
          type: 'installment',
          installmentNumber: installment.installment_number,
          amount: installment.amount,
          currency: installment.currency,
          dueDate: installment.due_date,
          status: installment.status
        };
      }
    }

    /*
     * ───────────────────────────────────────────────────────────────────────────
     * NEVER EARLY: DOES THIS ROW STILL FIT THE DUE DATE AS IT IS NOW?
     *
     * The row was written days ago against the due date of that moment. The
     * owner can have moved the date since (the invoice PUT accepts `due_date`),
     * and nothing re-read it: a "due in three days" note went to a client who
     * now had two weeks. `reminderTiming` holds the rules; this is the one
     * place every row passes through, after the "still owed" checks above and
     * before the gate, so a row that is not sendable today records no gate
     * decision at all.
     *
     * Today is the BUSINESS's date, never the UTC one: a date-only due date is
     * compared on the calendar the business keeps.
     * ───────────────────────────────────────────────────────────────────────────
     */
    const businessToday = await this.businessToday(userId);
    const currentDue = typeof entityDetails.dueDate === 'string' ? entityDetails.dueDate : null;
    if (currentDue) {
      const rowMetadata = reminder.metadata as Record<string, unknown> | null;
      const rawDaysBefore = Number(rowMetadata?.daysBefore);
      const rawOverdueDays = Number(rowMetadata?.overdueDays);
      const hasDaysBefore = reminder.reminder_type === 'upcoming_due' && Number.isFinite(rawDaysBefore);
      const hasMilestone = reminder.reminder_type === 'overdue' && Number.isFinite(rawOverdueDays);
      /* The business's lists, read only when the row carries a day to judge. */
      const config = hasDaysBefore || hasMilestone ? await this.getUserReminderConfig(userId) : null;
      const timing: ReminderTimingVerdict = reminderTiming({
        reminderType: reminder.reminder_type,
        daysBefore: hasDaysBefore ? rawDaysBefore : null,
        overdueDays: hasMilestone ? rawOverdueDays : null,
        dueDate: currentDue,
        businessToday,
        configuredDaysBefore: config?.daysBefore ?? [],
        configuredOverdueDays: config?.overdueDays,
        automatic: sender !== 'owner',
      });

      if (!timing.send) {
        const rescheduleTo =
          timing.reason === 'before_its_day'
            ? businessInstant(
                timing.sendOn,
                `${String(SEND_WINDOW_START).padStart(2, '0')}:00`,
                await this.businessZone(userId)
              ).toISOString()
            : undefined;

        logger.info(
          {
            reminderId: reminder.id,
            reminderType: reminder.reminder_type,
            dueDate: currentDue,
            businessToday,
            reason: timing.reason,
            ...(rescheduleTo ? { rescheduleTo } : {}),
          },
          'Reminder held back: it does not fit the current due date today'
        );

        return {
          sent: false,
          errorMessage: `Not sent: ${timing.reason.replace(/_/g, ' ')}`,
          skipped: true,
          notYet: true,
          ...(rescheduleTo ? { rescheduleTo } : {}),
        };
      }
    }

    const includePaymentLink = (reminder.metadata as Record<string, unknown>)?.includePaymentLink !== false;
    /* The owner's note on a reminder she released from hold (slice 7, section 2.3). Email only. */
    const rawNote = (reminder.metadata as Record<string, unknown> | null)?.ownerNote;
    const ownerNote = typeof rawNote === 'string' && rawNote.trim() ? rawNote.trim().slice(0, 500) : null;

    /*
     * ───────────────────────────────────────────────────────────────────────────
     * THE ONE PRE-SEND GATE (Learning Loop Phase A slice 5a, J-R2, J-R3, S-1/S-2).
     *
     * At DISPATCH, on the claimed row, after every "is it still owed" check
     * above and immediately before the channel send (durable-queue-drain step
     * 6). Both halves of this service pass through here: the before-due and
     * due-today reminders and the overdue milestones.
     *
     * The invoice is placed on its own timeline (`senderOrder`): an overdue row
     * is placed on the milestone it was scheduled for (`metadata.overdueDays`),
     * never on the hour it happened to drain, so a reminder pushed past midnight
     * by the send-hour window is still the chaser's. A before-due or due-today
     * row is day 0 or earlier. An instalment has no invoice row, so its key is
     * namespaced (`installment:<id>`). The row itself is this user's claimed
     * row, so the entity is never a bare id from a payload (SR-12).
     * ───────────────────────────────────────────────────────────────────────────
     */
    const dueRaw = typeof entityDetails.dueDate === 'string' ? entityDetails.dueDate : null;
    /* Whole days on the business's calendar, as everywhere else on this path.
       It subtracted a UTC midnight from `Date.now()`, which drifts by the
       business's offset and could place a row on the wrong side of day 0. */
    const calendarDaysPast = dueRaw ? overdueCalendarDays(dueRaw, businessToday) : NaN;
    const daysPastDue = Number.isFinite(calendarDaysPast) ? calendarDaysPast : undefined;
    const milestoneDay = Number((reminder.metadata as Record<string, unknown> | null)?.overdueDays);
    const ageDays =
      reminder.reminder_type === 'overdue'
        ? Number.isFinite(milestoneDay)
          ? milestoneDay
          : daysPastDue
        : daysPastDue === undefined
          ? undefined
          : Math.min(0, daysPastDue);

    const gate = await preSendGate({
      userId,
      jobId: 'invoice_chase',
      entity: {
        type: 'invoice',
        id: reminder.invoice_id ?? `installment:${reminder.installment_id ?? reminder.id}`,
        ...(ageDays !== undefined ? { ageDays } : {}),
        ...(dueRaw ? { since: dueRaw } : {}),
      },
      contactId: reminder.contact_id ?? null,
      sender,
      origin: { queue: 'payment_reminders', rowId: reminder.id },
      amount: Number.isFinite(Number(entityDetails.amount)) ? Number(entityDetails.amount) : null,
      currency: typeof entityDetails.currency === 'string' ? entityDetails.currency : null,
      /* Stored only if the gate holds it (A2-R1): what the held card shows, and
         what the release needs to send the same reminder by the same channel. */
      message: {
        kind: 'payment_reminder',
        channel: reminder.channel,
        reminderType: reminder.reminder_type,
        invoiceNumber: typeof entityDetails.invoiceNumber === 'string' ? entityDetails.invoiceNumber : null,
        installmentNumber: typeof entityDetails.installmentNumber === 'number' ? entityDetails.installmentNumber : null,
        clientName: typeof entityDetails.clientName === 'string' ? entityDetails.clientName : null,
        dueDate: dueRaw,
        includePaymentLink,
      },
      ...(factsFor ? { facts: await factsFor(userId) } : {}),
    });

    if (!mayProceed(gate)) {
      return { sent: false, errorMessage: null, skipped: true, gate };
    }

    // Send based on channel
    let sent = false;
    let errorMessage: string | null = null;
    /* Set when the message definitely did not leave, so the claim is released (W-Q5). */
    const outcome: { definitelyNotSent?: boolean } = {};

    try {
      switch (reminder.channel) {
        case 'email':
          sent = await this.sendEmailReminder(
            userId,
            {
              email: contact.email ?? '',
              first_name: contact.first_name ?? '',
              last_name: contact.last_name ?? '',
            },
            entityDetails,
            includePaymentLink,
            reminder.contact_id ?? null,
            outcome,
            ownerNote
          );
          break;
        case 'sms':
          sent = await this.sendSmsReminder({ phone: contact.phone ?? '' }, entityDetails);
          /* No SMS provider exists: nothing can have left. */
          outcome.definitelyNotSent = !sent;
          break;
        case 'in_app':
          sent = await this.sendInAppReminder(userId, reminder.contact_id, entityDetails);
          outcome.definitelyNotSent = !sent;
          break;
      }
    } catch (sendError) {
      errorMessage = sendError instanceof Error ? sendError.message : String(sendError);
      logger.error({ err: sendError, reminderId: reminder.id }, 'Failed to send reminder');
    }

    if (!sent && outcome.definitelyNotSent) await recordSendFailed(gate, userId);

    return { sent, errorMessage, gate, ...(!sent && !outcome.definitelyNotSent ? { unconfirmed: true } : {}) };
  }

  /**
   * Send email reminder (placeholder - integrate with email service)
   */

  /**
   * The reminder itself. Actually sends now.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * WHAT THIS REPLACES
   *
   * A stub. It logged "Would send payment reminder email" and returned
   * `true; // Simulated success`, so the queue row was marked SENT, the run
   * stats counted it, and a `reminder.sent` audit event was written — while no
   * client received anything. Every signal inside the product reported a
   * delivery that never happened, which is why nobody noticed for as long as
   * they did. `entitlements/config/catalog.ts` had this recorded as
   * `not_built` with exactly that reasoning.
   *
   * REUSES THE CHASE TEMPLATE. `generateChaseInvoiceEmail` already writes this
   * message for the insight-triggered path, and the two chases should not read
   * differently to a client depending on which internal route produced them.
   *
   * SENT AS THE BUSINESS. `ownerUserId` puts the business's name on the
   * envelope and its owner in Reply-To — a request for money from a company
   * the recipient has never heard of is ignored, or reported.
   *
   * TRANSACTIONAL, deliberately. It concerns a debt the recipient already owes
   * under an agreement they entered; it is not an attempt to sell them
   * anything, and it is not gated on marketing consent.
   * ───────────────────────────────────────────────────────────────────────────
   */
  private async sendEmailReminder(
    userId: string,
    contact: { email: string; first_name: string; last_name: string },
    entityDetails: Record<string, unknown>,
    includePaymentLink: boolean,
    /*
     * The client being chased, so the send is recorded against them.
     *
     * Without it a chase leaves no `email_sends` row, so the delivery webhook
     * has nothing to match — and a chase that bounced is indistinguishable from
     * a client ignoring it. That difference is the whole reason to chase again,
     * or to stop.
     */
    contactId: string | null,
    /*
     * Filled in when the message DEFINITELY did not leave, so the dispatcher can
     * release the gate's claim (Learning Loop Phase A, W-Q5). A throw or an
     * unknown transport outcome leaves it unset: the claim then stands.
     */
    outcome?: { definitelyNotSent?: boolean },
    /** The owner's note above the fixed copy (slice 7 release). Escaped by the template. */
    ownerNote?: string | null
  ): Promise<boolean> {
    const to = contact.email?.trim();
    if (!to) {
      logger.warn({ userId }, 'Payment reminder has no email address');
      if (outcome) outcome.definitelyNotSent = true;
      return false;
    }

    try {
      const [locale, profileResult] = await Promise.all([
        getBusinessLocale(userId),
        businessProfileRepository.findByUserId(userId),
      ]);
      const profile = profileResult.data as Record<string, unknown> | null;
      const branding = await resolveEmailBranding(userId, locale, profileResult.data);

      const businessName =
        (profile?.company_name as string) ||
        (profile?.invoice_company_name as string) ||
        'your provider';

      const dueRaw = entityDetails.dueDate as string | null | undefined;
      const dueDate = dueRaw ? new Date(dueRaw) : null;

      /*
       * Floored at zero. A reminder can run on the due date itself — day 0 of
       * `payment_overdue_reminder_days` — and "-1 days overdue" is not a
       * sentence.
       */
      const daysOverdue = dueDate
        ? Math.max(0, Math.floor((Date.now() - dueDate.getTime()) / 86_400_000))
        : 0;

      const clientName =
        (entityDetails.clientName as string)?.trim() ||
        [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim() ||
        'there';

      const { subject, html } = generateChaseInvoiceEmail({
        clientName,
        businessName,
        invoiceNumber: String(entityDetails.invoiceNumber ?? ''),
        amount: Number(entityDetails.amount ?? 0),
        currency: String(entityDetails.currency ?? 'USD'),
        dueDate,
        daysOverdue,
        /*
         * One of OUR pages, always: the portal where this invoice has a
         * booking behind it, the invoice page where it does not.
         *
         * This was keyed on Stripe's hosted URL, and only two of eleven
         * invoices on this database carry one — an invoice raised outside
         * Stripe has none — so most chases said "you owe £500" and offered no
         * way to act on it. Both of our pages handle the paid, pending and
         * manual-instructions cases and both now take the card themselves, so
         * there is a link to offer on every invoice.
         *
         * Withheld entirely when the owner asked for no link on this reminder.
         */
        payUrl: includePaymentLink ? await payLinkFor(entityDetails, userId) : null,
        branding,
        locale,
        ownerNote: ownerNote ?? null,
      });

      const result = await sendEmail({
        kind: 'transactional',
        to: [to],
        subject,
        html,
        ownerUserId: userId,
        /*
         * Urgent only once it is actually late, the same line the subject
         * branches on. This service sends the pre-due courtesy too, and that
         * one must not arrive flagged: a sender who marks everything urgent
         * teaches clients and filters to discount the flag. `urgent` on
         * `SendEmailBase` records which headers it sets and which client
         * ignores them.
         */
        urgent: daysOverdue > 0,
      });

      // Recorded either way, and before the early return: a chase that failed
      // is exactly what someone will look for later.
      await recordEmailSend({
        userId,
        contactId,
        toEmail: to,
        subject,
        bodyHtml: html,
        result,
      });

      if (!result.sent) {
        // Reported, not swallowed: the caller records this against the row so
        // the reason survives somewhere a person can read it.
        logger.error(
          { userId, to, error: result.error ?? result.blocked },
          'Payment reminder not sent'
        );
        if (outcome && isDefiniteRejection(result)) outcome.definitelyNotSent = true;
        return false;
      }

      logger.info(
        { userId, invoiceNumber: entityDetails.invoiceNumber, daysOverdue, provider: result.provider },
        'Payment reminder sent'
      );
      return true;
    } catch (err) {
      logger.error({ err, userId }, 'Payment reminder threw');
      return false;
    }
  }

  /**
   * Send SMS reminder (placeholder)
   */
  private async sendSmsReminder(
    contact: { phone: string },
    entityDetails: Record<string, unknown>
  ): Promise<boolean> {
    /*
     * NOT BUILT, and says so.
     *
     * It returned `true` — so a reminder on the SMS channel was marked SENT,
     * counted in the run stats and audited as `reminder.sent`, while nothing
     * left the building. That is the same invisible failure the email sender
     * had, and the reason it went unnoticed for as long as it did.
     *
     * Returning false records it as a failure, which is what it is. The row
     * carries the reason, the owner can see the channel does not work, and
     * `sms.messages` stays `not_built` in the entitlements catalog until a
     * provider is wired.
     */
    logger.warn({
      to: contact.phone,
      amount: entityDetails.amount,
      dueDate: entityDetails.dueDate,
    }, 'SMS reminders are not implemented — no provider is configured');

    return false;
  }

  /**
   * Send in-app notification
   */
  private async sendInAppReminder(
    userId: string,
    contactId: string,
    entityDetails: Record<string, unknown>
  ): Promise<boolean> {
    // TODO: Integrate with in-app notification system
    logger.info({
      userId,
      contactId,
      amount: entityDetails.amount,
      dueDate: entityDetails.dueDate
    }, 'In-app reminders are not implemented — nothing was delivered');

    // False for the same reason as the SMS channel above: a channel that
    // delivers nothing must not report a send.
    return false;
  }

  // ==================== CANCELLATION ====================

  /**
   * Cancel a specific reminder
   */
  async cancelReminder(
    reminderId: string,
    userId: string
  ): Promise<PaymentReminderServiceResult<void>> {
    try {
      const { error } = await this.reminderRepo.cancel(reminderId, userId);

      if (error) throw error;

      await emitPaymentEvent(userId, {
        eventType: 'reminder.cancelled',
        entityType: 'reminder',
        entityId: reminderId,
        metadata: {}
      });

      logger.info({ reminderId }, 'Reminder cancelled');
      return { data: null, error: null };
    } catch (error) {
      logger.error({ err: error, reminderId, userId }, 'Failed to cancel reminder');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Cancel all reminders for an invoice
   */
  async cancelInvoiceReminders(
    invoiceId: string,
    userId: string
  ): Promise<PaymentReminderServiceResult<number>> {
    try {
      const { data, error } = await this.reminderRepo.cancelByInvoice(invoiceId, userId);

      if (error) throw error;

      const cancelledCount = data || 0;
      logger.info({ invoiceId, cancelledCount }, 'Invoice reminders cancelled');
      return { data: cancelledCount, error: null };
    } catch (error) {
      logger.error({ err: error, invoiceId, userId }, 'Failed to cancel invoice reminders');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Cancel all reminders for an installment
   */
  async cancelInstallmentReminders(
    installmentId: string,
    userId: string
  ): Promise<PaymentReminderServiceResult<number>> {
    try {
      const { data, error } = await this.reminderRepo.cancelByInstallment(installmentId, userId);

      if (error) throw error;

      const cancelledCount = data || 0;
      logger.info({ installmentId, cancelledCount }, 'Installment reminders cancelled');
      return { data: cancelledCount, error: null };
    } catch (error) {
      logger.error({ err: error, installmentId, userId }, 'Failed to cancel installment reminders');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The owner changed an invoice's due date: move its pending before-due and
   * due-day reminders to the days they now belong on.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * A CONVENIENCE, NOT THE GUARANTEE. The guarantee is the send-time check in
   * `dispatchReminderRow` (`reminderTiming`), which refuses an early row
   * whoever forgot to move it. This keeps the queue truthful in between, so
   * anything reading "the next reminder" shows the real day.
   *
   * Only rows the schedule wrote are touched: `due_today`, and `upcoming_due`
   * with a numeric `metadata.daysBefore`. A day already gone (the due date
   * moved earlier) or no longer on the business's list is cancelled; the
   * overdue milestones take it from there. Nothing is ADDED: an invoice that
   * had no pre-due reminders gets none from an edit.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async realignPendingReminders(
    userId: string,
    invoiceId: string,
    dueDate: string
  ): Promise<PaymentReminderServiceResult<number>> {
    try {
      const { data: rows, error } = await this.reminderRepo.list(userId, {
        invoiceId,
        status: 'pending',
        limit: 50,
      });
      if (error) throw error;

      const zone = await this.businessZone(userId);
      const today = businessDateKey(new Date(), zone);
      const due = dueDate.slice(0, 10);
      let changed = 0;
      let configuredDaysBefore: number[] | null = null;

      for (const row of rows ?? []) {
        let daysBefore: number | null = null;
        if (row.reminder_type === 'due_today') {
          daysBefore = 0;
        } else if (row.reminder_type === 'upcoming_due') {
          const raw = Number((row.metadata as Record<string, unknown> | null)?.daysBefore);
          daysBefore = Number.isFinite(raw) ? raw : null;
        }
        if (daysBefore === null) continue;

        const rightDay = shiftBusinessDateKey(due, -daysBefore);
        if (businessDateKey(new Date(row.scheduled_at), zone) === rightDay) continue;

        if (row.reminder_type === 'upcoming_due' && configuredDaysBefore === null) {
          configuredDaysBefore = (await this.getUserReminderConfig(userId)).daysBefore;
        }
        const offTheList =
          row.reminder_type === 'upcoming_due' && !(configuredDaysBefore ?? []).includes(daysBefore);
        /* A "due soon" note on the eve of the due date or later is the
           consecutive-days case the schedule exists to prevent. */
        const tooLate =
          rightDay < today ||
          (row.reminder_type === 'upcoming_due' && today > shiftBusinessDateKey(due, -2) && rightDay < due);

        if (offTheList || tooLate) {
          const { data: cancelled, error: cancelError } = await this.reminderRepo.cancel(row.id, userId);
          if (cancelError) throw cancelError;
          /* Only rows that really changed: one claimed meanwhile matches nothing (SA S6). */
          changed += cancelled ?? 0;
          continue;
        }

        const opensAt = businessInstant(rightDay, `${String(SEND_WINDOW_START).padStart(2, '0')}:00`, zone);
        const at = await this.sendableAt(opensAt > new Date() ? opensAt : new Date(), userId);
        const { data: moved, error: moveError } = await this.reminderRepo.reschedule(row.id, userId, at);
        if (moveError) throw moveError;
        changed += moved ?? 0;
      }

      if (changed > 0) {
        logger.info({ userId, invoiceId, dueDate: due, changed }, 'Pending reminders realigned to the new due date');
      }
      return { data: changed, error: null };
    } catch (error) {
      logger.error({ err: error, userId, invoiceId }, 'Failed to realign pending reminders');
      return { data: null, error: error as Error };
    }
  }

  // ==================== BATCH PROCESSING (CRON) ====================

  /**
   * Process all due reminders (called by cron)
   */
  async processDueReminders(): Promise<{
    processed: number;
    sent: number;
    failed: number;
    /** Stopped by the pre-send gate: another sender owns it, or it already went out (Phase A 5a). */
    gated?: number;
    /** The gate could not tell who handles it; waiting, no attempt spent (SR-11). */
    deferred?: number;
    /** Too early for the invoice's current due date; moved to its right day. */
    rescheduled?: number;
  }> {
    /* `rescheduled` appears only when something was moved, so a run with none
       reports exactly the shape it always did. */
    const stats: {
      processed: number; sent: number; failed: number; gated: number; deferred: number; rescheduled?: number;
    } = { processed: 0, sent: 0, failed: 0, gated: 0, deferred: 0 };
    const runnerId = crypto.randomUUID();
    /* One "who handles this" load per business per run, not per row (SA R-3). */
    const factsFor = createHandlerFactsCache();

    logger.info('Processing due reminders');

    try {
      // 1. Reaper first (safety-net sweep) — reclaim rows stuck in `processing`.
      const { data: reaped } = await this.reminderRepo.reapStale(LEASE_SECONDS, MAX_ATTEMPTS);
      if (reaped && reaped.length > 0) {
        logger.info({ reclaimed: reaped.length }, 'Reaped stale reminders');
      }

      // 2. Atomically claim a batch of due pending reminders (flips pending→processing).
      const { data: claimed, error: claimError } = await this.reminderRepo.claimDue(runnerId, 100);
      if (claimError) throw claimError;

      if (!claimed || claimed.length === 0) {
        logger.info('No due reminders to process');
        return stats;
      }

      logger.info({ count: claimed.length, runnerId }, 'Claimed due reminders');

      // 3. Dispatch each claimed row (the claimed row is the unit of work + idempotency).
      for (const reminder of claimed) {
        stats.processed++;
        try {
          const { sent, errorMessage, skipped, gate, rescheduleTo } = await this.dispatchReminderRow(
            reminder,
            'chaser:chase_invoices',
            factsFor
          );

          /*
           * Too early for the invoice's CURRENT due date (it was moved later
           * after this row was written). Not lost and not sent: the claimed row
           * goes back to `pending` on the right day, with the attempt given
           * back, so waiting costs it nothing. See `reminderTiming`.
           */
          if (rescheduleTo) {
            const { data: moved, error: moveError } = await this.reminderRepo.reschedule(
              reminder.id,
              reminder.user_id,
              rescheduleTo,
              { claimedAttempts: reminder.attempts ?? 1 }
            );
            if (moveError) {
              logger.error({ err: moveError, reminderId: reminder.id }, 'Could not move an early reminder; the reaper will return it');
            } else if ((moved ?? 0) > 0) {
              /* Counted only when the row really moved (SA S5). */
              stats.rescheduled = (stats.rescheduled ?? 0) + 1;
            }
            continue;
          }

          /*
           * The pre-send gate stopped it (Learning Loop Phase A 5a). A deferral
           * goes back to `pending` with the attempt given back (SR-11); a
           * refusal is terminal `skipped`, pointing at its decision row. Neither
           * is a failure and neither emits a reminder event.
           */
          if (gate && !mayProceed(gate)) {
            if (gate.defer && gate.notBefore) {
              /*
               * The client spacing: this client heard about an invoice inside
               * the last three days (owner decision 2026-12-09). Moved to the
               * first allowed day, with the attempt given back; never dropped.
               * `reminderTiming` then judges it on that day: an overdue step
               * survives a spacing move, a "due soon" or "due today" note whose
               * day has gone is dropped and the next step carries the chase.
               */
              const { error: spacingMoveError } = await this.reminderRepo.reschedule(
                reminder.id,
                reminder.user_id,
                await this.sendableAt(new Date(gate.notBefore), reminder.user_id),
                { claimedAttempts: reminder.attempts ?? 1 }
              );
              if (spacingMoveError) {
                logger.error({ err: spacingMoveError, reminderId: reminder.id }, 'Could not move a spaced reminder; the reaper will return it');
              }
              stats.deferred++;
            } else if (gate.defer) {
              await this.reminderRepo.defer(
                reminder.id,
                reminder.user_id,
                reminder.attempts ?? 1,
                new Date(Date.now() + GATE_DEFER_MS).toISOString()
              );
              stats.deferred++;
            } else {
              await this.reminderRepo.markSkipped(reminder.id, reminder.user_id, refusalReason(gate), gate.decisionId);
              stats.gated++;
            }
            continue;
          }

          // Persist terminal status on the claimed row (B1 user-scoped; B2 no updated_at).
          // Settled-and-skipped is `cancelled`, so the failure count stays a
          // count of things that actually failed.
          const { error: statusError } = await this.reminderRepo.updateStatus(
            reminder.id,
            reminder.user_id,
            {
              status: sent ? 'sent' : skipped ? 'cancelled' : 'failed',
              sent_at: sent ? new Date().toISOString() : null,
              error_message: errorMessage
            }
          );
          if (statusError) {
            logger.error({ err: statusError, reminderId: reminder.id }, 'Failed to persist reminder status');
          }

          if (sent) stats.sent++;
          else if (!skipped) stats.failed++;

          // Emit outcome event.
          await emitPaymentEvent(reminder.user_id, {
            eventType: sent ? 'reminder.sent' : skipped ? 'reminder.cancelled' : 'reminder.failed',
            entityType: 'reminder',
            entityId: reminder.id,
            contactId: reminder.contact_id,
            metadata: {
              channel: reminder.channel,
              invoiceId: reminder.invoice_id,
              installmentId: reminder.installment_id,
              error: errorMessage
            }
          });
        } catch (error) {
          logger.error({ err: error, reminderId: reminder.id }, 'Error processing reminder');
          stats.failed++;

          // Mark the claimed row failed (leave the reaper to retry/dead-letter otherwise).
          await this.reminderRepo.updateStatus(reminder.id, reminder.user_id, {
            status: 'failed',
            error_message: error instanceof Error ? error.message : String(error)
          });
        }
      }

      /* Logged once per run, not once per row (SA SR-11). */
      if (stats.deferred > 0) {
        logger.warn({ deferred: stats.deferred }, 'Some reminders wait: who handles them could not be read this run');
      }
      logger.info(stats, 'Completed processing due reminders');
      return stats;
    } catch (error) {
      logger.error({ err: error }, 'Failed to process due reminders');
      throw error;
    }
  }

  /**
   * Check for overdue items and schedule overdue reminders
   */
  async processOverdueItems(): Promise<{
    overdueInvoices: number;
    overdueInstallments: number;
    remindersScheduled: number;
  }> {
    const stats = { overdueInvoices: 0, overdueInstallments: 0, remindersScheduled: 0 };
    /*
     * The scan bound is deliberately one day WIDE, and the real "is it late"
     * decision is made per business below.
     *
     * This cron fires at 08:00 UTC for everyone. Comparing `due_date` against
     * the UTC day told a business in Honolulu its invoice was overdue while it
     * was still 22:00 on the due date there — the client was chased for a debt
     * that was not yet late — and told one in Auckland nothing until most of
     * the following day had gone. A date-only column has to be compared on the
     * calendar the business keeps, so the query now over-selects by a day and
     * `overdueCalendarDays` decides.
     */
    const scanBound = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    logger.info('Checking for overdue items');

    try {
      /*
       * Both statuses, and that is a fix rather than a widening.
       *
       * This asked for `status = 'sent'` alone, while `markOverdueInvoices`
       * rewrites a late invoice from 'sent' to 'overdue'. Whoever ran first
       * won: a business that opened its dashboard before this cron had its
       * invoices restamped 'overdue', they fell out of this scan, and the
       * client was never reminded — silently, and only for the businesses
       * paying enough attention to check their dashboard.
       *
       * Reading both statuses makes the scan independent of who marked what.
       * It cannot double-send: the `findRecentByInvoice` check below skips any
       * invoice already reminded in the last 24 hours.
       */
      /*
       * STATUS IS NOT ENOUGH TO SAY THE MONEY IS STILL OWED.
       *
       * ───────────────────────────────────────────────────────────────────────
       * `20260828d_invoice_refund_state.sql` says it outright: `refund_status`
       * is the field to read, and `status` is a projection. An invoice refunded
       * without having first been marked paid keeps `sent` or `overdue` forever
       * — and this scan chased it.
       *
       * Live on this account, both client-facing:
       *
       *   INV-00011  overdue  paid 29 Sep  refunded ₪300 in full
       *   INV-00012  sent     paid 29 Sep  refunded ₪150 in full
       *
       * Both were emailed to the client asking for money they had already paid,
       * and whose Stripe page shows PAID — so the client clicks the link in the
       * chase and is told nothing is due. The same two also reached the owner's
       * daily briefing as receivables.
       *
       * `paid_at` is the other half: `isSettledInvoice` treats either it or the
       * status as settled, "because they can disagree — a processor webhook may
       * stamp `paid_at` before the status transition lands".
       *
       * Filtered in the QUERY rather than after it, so a page of 100 cannot
       * fill with settled invoices and starve the ones genuinely owed.
       * ───────────────────────────────────────────────────────────────────────
       */
      const { data: overdueInvoices } = await this.supabase
        .from('payment_invoices')
        /* `created_at` is read for the grace floor below: an invoice raised
           after its own due date is born overdue, and must not be chased in
           the same minute it is sent. */
        .select('id, user_id, contact_id, due_date, booking_id, payment_terms, created_at')
        .in('status', ['sent', 'overdue'])
        .is('paid_at', null)
        .is('refunded_at', null)
        .or('refund_status.is.null,refund_status.eq.none')
      /*
       * ── ORDERED, AND LOUD WHEN THE PAGE IS FULL ─────────────────────────────
       *
       * This was `.limit(100)` with no ORDER BY, platform-wide. Past a hundred
       * rows PostgREST returns an arbitrary hundred, so the SAME subset can be
       * chased every night while the rest are never chased at all -- and the
       * run reports a healthy count either way, because it only ever counted
       * what it read. One owner's debts silently crowd out another's.
       *
       * `due_date` ascending makes the choice the oldest debt rather than an
       * arbitrary one, so the cap degrades predictably instead of randomly.
       * The warning below is the part that matters: a full page means rows were
       * left, and that must be visible rather than inferred.
       */
        .lt('due_date', scanBound)
        .order('due_date', { ascending: true })
        .limit(OVERDUE_SCAN_PAGE);

      if (overdueInvoices && overdueInvoices.length === OVERDUE_SCAN_PAGE) {
        logger.warn(
          { scanned: OVERDUE_SCAN_PAGE, pass: 'invoices' },
          'Overdue invoice scan filled its page; older invoices were not read this run'
        );
      }

      if (overdueInvoices && overdueInvoices.length > 0) {
        stats.overdueInvoices = overdueInvoices.length;

        /*
         * Which of these are waiting on an appointment that has not happened?
         *
         * Read once for the batch rather than per invoice — this loop already
         * makes several round trips per row and does not need another.
         */
        const futureSession = await this.bookingsStillAhead(
          overdueInvoices
            .filter(inv => isServiceDateInvoice(inv))
            .map(inv => inv.booking_id as string)
        );

        for (const invoice of overdueInvoices) {
          /*
           * DO NOT CHASE FOR A SESSION THAT HAS NOT HAPPENED YET.
           *
           * ───────────────────────────────────────────────────────────────────
           * A booking's invoice is due on the day of the appointment — that is
           * its rule, and those words are printed on it. Moving the appointment
           * does not move the invoice, so a session pushed from October to
           * November left a bill dated October: overdue the next day, and the
           * client chased on its overdue milestones (then days 1, 3 and 7), in the owner's name, for a
           * session a month away.
           *
           * The date is deliberately NOT moved to fix this. Rescheduling is
           * something the CLIENT can do from their own link, with no limit, so
           * a due date that followed the appointment would let anyone defer
           * their own bill indefinitely by moving it again.
           *
           * Narrow on purpose: only invoices carrying the service-date rule.
           * `due_on_receipt`, and the N-day terms a quote carries, are
           * deadlines the client actually agreed to and are chased on their own
           * date whatever the appointment is doing.
           * ───────────────────────────────────────────────────────────────────
           */
          if (waitsForItsSession(invoice, futureSession)) continue;

          // Whole days late on the BUSINESS's calendar; 0 or less means the
          // due date has not passed where the business is, so it is not late.
          const businessTodayKey = await this.businessToday(invoice.user_id);
          const overdueDays = overdueCalendarDays(invoice.due_date, businessTodayKey);
          if (overdueDays <= 0) continue;
          // Not the middle of this business's night. A run that misses the
          // window loses nothing: the step is still owed on the next run, inside
          // its bound (see `overdueMilestoneToChase`).
          if (!(await this.isSendHour(invoice.user_id))) continue;

          // Get user's overdue reminder days
          const config = await this.getUserReminderConfig(invoice.user_id);

          /*
           * Has this business agreed to us chasing on its behalf?
           *
           * Asked before the day-of-the-month arithmetic, because the question
           * is not "is today a reminder day" but "may we write to this client
           * about a debt at all". A business that has not said yes is skipped
           * whatever the calendar says. See `ReminderConfig.chaseOverdue`.
           */
          if (!config.chaseOverdue) continue;

          /*
           * ───────────────────────────────────────────────────────────────────
           * THE STEP OWED TODAY, NOT ONLY THE STEP THAT FALLS TODAY.
           *
           * This matched `config.overdueDays.includes(overdueDays)` exactly,
           * and then skipped the invoice for three more reasons (the client
           * had heard about another invoice inside 24 hours, the invoice was
           * inside its day of grace, the send hour), each a `continue`. The
           * next day matched no step, so the step was lost for good. Live,
           * 2026-12-09: INV-00034, due and raised on 6 December, never got its
           * day-1 or day-3 reminder because the same client had been emailed
           * about other invoices on those mornings.
           *
           * Now the latest step on or before today is owed until its bound
           * (`overdueMilestoneToChase`, the same bound the drain enforces), and
           * it is written once: a row for this invoice written on or after the
           * step's day covers it. Spacing between invoice emails to the client
           * is ONE rule, the pre-send gate's (3 calendar days, atomic per
           * client); the row written here is moved by the drain to the first
           * day the gate allows, never dropped inside the bound.
           * ───────────────────────────────────────────────────────────────────
           */
          const milestone = overdueMilestoneToChase(overdueDays, config.overdueDays);
          if (milestone === null) continue;

          const stepDayStart = businessInstant(
            shiftBusinessDateKey(invoice.due_date.slice(0, 10), milestone),
            '00:00',
            await this.businessZone(invoice.user_id)
          ).toISOString();
          const { data: covered, error: coveredError } = await this.reminderRepo.findRecentByInvoice(
            invoice.id,
            'overdue',
            stepDayStart
          );
          if (coveredError || covered === null) {
            /* Unreadable: write nothing this run; the next run asks again,
               still inside the step's bound. */
            logger.warn({ invoiceId: invoice.id, milestone }, 'Could not tell whether this step was written; trying next run');
            continue;
          }
          if (covered.length > 0) continue;

          /*
           * And has this DEBT been chased under its earlier name? A stage
           * chased on its milestone, billed the next day, arrives as a new
           * invoice already past its own due date, so the same step would fire
           * again on a different key. Waiting a day is not losing it: the step
           * is still owed tomorrow, inside its bound.
           */
          const { data: chasedAsStage, error: debtHistoryError } =
            await this.reminderRepo.findRecentForInvoiceDebt(
              invoice.id,
              'overdue',
              new Date(Date.now() - CLIENT_STATEMENT_FLOOR_MS).toISOString(),
              INBOX_STATUSES
            );

          if (debtHistoryError || chasedAsStage === null) {
            logger.warn(
              { invoiceId: invoice.id },
              'Could not read this debt chase history; not chasing this run'
            );
            continue;
          }

          if (chasedAsStage.length > 0) {
            logger.info(
              { invoiceId: invoice.id },
              'This debt was already chased as an instalment; waiting a day before chasing it as an invoice'
            );
            continue;
          }

          if (!invoice.contact_id) continue;

          /*
           * An invoice must have been sitting a while before it is late in any
           * sense the client would recognise (INVOICE_CHASE_GRACE_MS: a stage
           * billed after its due date is created already past it). The step is
           * DEFERRED to the end of the grace, not skipped: skipping is how
           * INV-00034, raised on its own due date, lost its first reminder.
           */
          const raisedAt = invoice.created_at ? Date.parse(invoice.created_at) : NaN;
          const graceEndsAt = Number.isFinite(raisedAt) ? raisedAt + INVOICE_CHASE_GRACE_MS : 0;
          const scheduledAt = new Date(Math.max(Date.now(), graceEndsAt)).toISOString();

          const result = await this.scheduleReminder(invoice.user_id, {
            invoiceId: invoice.id,
            contactId: invoice.contact_id,
            reminderType: 'overdue',
            scheduledAt,
            /* The STEP, not today's count: the gate places the row on it and
               the drain bounds it by it (D11). */
            metadata: { overdueDays: milestone }
          });

          if (result.data) {
            stats.remindersScheduled++;
          }

          // Emit overdue event
          await emitPaymentEvent(invoice.user_id, {
            eventType: 'invoice.overdue',
            entityType: 'invoice',
            entityId: invoice.id,
            contactId: invoice.contact_id,
            metadata: { overdueDays, milestone }
          });
        }
      }

      // Get overdue installments
      const { data: overdueInstallments } = await this.supabase
        .from('payment_plan_installments')
        .select('id, user_id, contact_id, due_date')
        .eq('status', 'pending')
        .lt('due_date', scanBound)
        /* Same reasoning as the invoice pass above: oldest first, and say so
           when the page fills rather than reporting a healthy count. */
        .order('due_date', { ascending: true })
        .limit(OVERDUE_SCAN_PAGE);

      if (overdueInstallments && overdueInstallments.length === OVERDUE_SCAN_PAGE) {
        logger.warn(
          { scanned: OVERDUE_SCAN_PAGE, pass: 'installments' },
          'Overdue instalment scan filled its page; older periods were not read this run'
        );
      }

      if (overdueInstallments && overdueInstallments.length > 0) {
        stats.overdueInstallments = overdueInstallments.length;

        for (const installment of overdueInstallments) {
          // Same calendar-day rule as the invoices above.
          const overdueDays = overdueCalendarDays(
            installment.due_date,
            await this.businessToday(installment.user_id)
          );
          if (overdueDays <= 0) continue;
          // Not the middle of this business's night.
          if (!(await this.isSendHour(installment.user_id))) continue;

          const config = await this.getUserReminderConfig(installment.user_id);

          // Same consent, same reason: a late instalment is money owed, and the
          // client hears about it in the owner's name.
          if (!config.chaseOverdue) continue;

          /*
           * The step owed today, written once, and spaced by the gate: the same
           * rule as the invoice pass above (`overdueMilestoneToChase`). The
           * client floor that skipped the other stages of a client is gone; it
           * lost steps. The pre-send gate keeps the client's invoice emails
           * three calendar days apart, and the drain moves the rest to the first
           * allowed day inside each step's bound. Never a `continue` here: the
           * loop body goes on to mark the period `overdue` below.
           */
          const milestone = overdueMilestoneToChase(overdueDays, config.overdueDays);
          if (milestone !== null && installment.contact_id) {
            const stepDayStart = businessInstant(
              shiftBusinessDateKey(String(installment.due_date).slice(0, 10), milestone),
              '00:00',
              await this.businessZone(installment.user_id)
            ).toISOString();
            const { data: covered, error: coveredError } = await this.reminderRepo.findRecentByInstallment(
              installment.id,
              'overdue',
              stepDayStart
            );

            if (coveredError || covered === null) {
              logger.warn(
                { installmentId: installment.id, milestone },
                'Could not tell whether this step was written; trying next run'
              );
            } else if (covered.length === 0) {
              const result = await this.scheduleReminder(installment.user_id, {
                installmentId: installment.id,
                contactId: installment.contact_id,
                reminderType: 'overdue',
                scheduledAt: new Date().toISOString(),
                metadata: { overdueDays: milestone }
              });

              if (result.data) {
                stats.remindersScheduled++;
              }

              // Emit overdue event
              await emitPaymentEvent(installment.user_id, {
                eventType: 'installment.overdue',
                entityType: 'installment',
                entityId: installment.id,
                contactId: installment.contact_id,
                metadata: { overdueDays, milestone }
              });
            }
          }

          /*
           * ── OVERDUE MEANS THE CLIENT IS LATE, NOT THAT WE NEVER ASKED ────
           *
           * This flipped any past-due period to `overdue` whether or not it
           * had ever been invoiced. An unbilled period then became unbillable:
           * `billDueDatedStages` selects `status = 'pending'`, and the claim in
           * `PaymentStageBillingService` requires `pending` too, so once the
           * label moved nothing could ever raise its invoice.
           *
           * The two run in the same cron, billing first — so this only bites
           * when a run is missed or the billing gate skipped the row. Either
           * way the period was stranded permanently and silently, in a status
           * that reads as the client's fault.
           *
           * `invoice_id` is the whole test: a period nobody has invoiced is
           * not late, it is unasked.
           */
          await this.supabase
            .from('payment_plan_installments')
            .update({ status: 'overdue', updated_at: new Date().toISOString() })
            .eq('id', installment.id)
            .eq('status', 'pending')
            .not('invoice_id', 'is', null);
        }
      }

      logger.info(stats, 'Completed processing overdue items');
      return stats;
    } catch (error) {
      logger.error({ err: error }, 'Failed to process overdue items');
      throw error;
    }
  }

  // ==================== CONFIGURATION ====================

  /**
   * The soonest moment a reminder for this business may go out, for a desired
   * time: exactly the rule `sendableAt` applies when a reminder is scheduled
   * (08:00–20:00 where the business is). Public for the admin retry of one
   * failed reminder (ADMIN_BOS_CLEANUP slice 7c, SA C7-8): reuse the rule,
   * never copy the window. Reads the business's zone only; writes, sends and
   * emits nothing.
   */
  async nextSendableAt(userId: string, desired: Date): Promise<Date> {
    return new Date(await this.sendableAt(desired, userId));
  }

  /**
   * Get user's reminder configuration
   */
  /**
   * The soonest moment a chasing email may go out.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * WHY THIS EXISTS, AND WHY IT IS HERE RATHER THAN IN THE CRON SCHEDULE
   *
   * `/api/cron/payment-reminders` ran daily at 08:00, and that was not a
   * scheduling decision — it was a quiet-hours rule implemented in `vercel.json`.
   * It worked, at the price of every reminder waiting up to a day: the route
   * finds what is due and stamps `scheduled_at: now`, so a debt that came due at
   * 09:00 was not noticed until the next morning.
   *
   * Moving the cron to hourly fixes the delay and, on its own, would chase
   * somebody for money at 03:40. The rule belongs in the data, next to the thing
   * it constrains, so the drain can run as often as it likes.
   *
   * WHY NOT HOLD A CLAIMED ROW INSTEAD
   *
   * Because `claim_due_payment_reminders` does `attempts = attempts + 1`, and
   * `MAX_ATTEMPTS` is 5. A row released back to `pending` each hour from 20:00
   * would burn 12 attempts by morning and the reaper would dead-letter a
   * perfectly good reminder. So the window is applied when `scheduled_at` is
   * written: a reminder is never DUE outside it, no claim is wasted, and no
   * attempt is spent waiting.
   *
   * THE ZONE IS THE BUSINESS'S, not the client's, because the client's is not
   * something this platform knows. It is the right proxy — a business's clients
   * are usually near it — and `user_preferences.timezone` is the documented
   * authority for the clock. A business that never set one resolves to UTC via
   * `safeTimezone`, which is a guess, but a bounded one: the window still holds,
   * it is just anchored to the wrong meridian.
   * ───────────────────────────────────────────────────────────────────────────
   */
  private async sendableAt(desired: Date, userId: string): Promise<string> {
    const zone = await this.businessZone(userId);
    const { hour } = businessClock(desired, zone);

    if (hour >= REMINDER_WINDOW_OPENS_AT && hour < REMINDER_WINDOW_CLOSES_AT) {
      return desired.toISOString();
    }

    // Before the window opens, today still works; at or after it closes, the
    // next chance is tomorrow morning.
    const dateKey = businessDateKey(desired, zone);
    const target = hour < REMINDER_WINDOW_OPENS_AT ? dateKey : shiftBusinessDateKey(dateKey, 1);
    const open = businessInstant(target, `${String(REMINDER_WINDOW_OPENS_AT).padStart(2, '0')}:00`, zone);

    logger.info(
      { userId, zone, desired: desired.toISOString(), held: open.toISOString() },
      'Reminder falls outside sending hours; scheduled for the next opening'
    );

    return open.toISOString();
  }

  /**
   * The date it is where a business is, cached for the life of one cron run.
   *
   * A single run walks up to 200 rows that mostly belong to a handful of
   * businesses; without the cache each row would re-read `user_preferences`.
   */
  private businessZoneCache = new Map<string, string>();

  private async businessZone(userId: string): Promise<string> {
    const cached = this.businessZoneCache.get(userId);
    if (cached) return cached;
    let zone = 'UTC';
    try {
      const { data } = await this.supabase
        .from('user_preferences')
        .select('timezone')
        .eq('user_id', userId)
        .maybeSingle();
      zone = safeTimezone(data?.timezone);
    } catch (err) {
      logger.warn({ err, userId }, 'Could not resolve business timezone for reminders; using UTC');
    }
    this.businessZoneCache.set(userId, zone);
    return zone;
  }

  /**
   * Of these bookings, which have not happened yet?
   *
   * A booking with no start time is a product rather than an appointment —
   * there is no session to wait for, so it is never "still ahead" and its
   * invoice is chased normally.
   *
   * An unreadable answer returns an EMPTY set, which means chasing proceeds.
   * That is the safer failure: the alternative silently stops chasing every
   * overdue invoice in the batch, and an owner would see their receivables go
   * quiet with nothing to explain it.
   */
  private async bookingsStillAhead(bookingIds: string[]): Promise<Set<string>> {
    if (bookingIds.length === 0) return new Set();

    try {
      const { data, error } = await this.supabase
        .from('scheduling_bookings')
        .select('id, start_time')
        .in('id', bookingIds)
        .gt('start_time', new Date().toISOString());

      if (error) throw error;

      return new Set((data || []).map((row: { id: string }) => row.id));
    } catch (error) {
      logger.warn(
        { err: error },
        'Could not tell which sessions are still ahead; chasing as usual'
      );
      return new Set();
    }
  }

  /**
   * Is the plan behind this period provably unable to charge?
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Two ways it can be: the plan itself has stopped, or the business no longer
   * has a payment account for it to charge through. Either way the card will
   * never be debited again, so the money the client still owes has to be asked
   * for another way.
   *
   * Everything here FAILS CLOSED. A period with no plan recorded, a plan that
   * cannot be read, an unreadable account — all answer "it can still charge",
   * so the period is left alone. The cost of that is an instalment nobody
   * invoices, which is visible in receivables. The cost of guessing the other
   * way is a client billed twice for the same period, which is not.
   * ───────────────────────────────────────────────────────────────────────────
   */
  private async planCanNoLongerCharge(stage: {
    user_id: string;
    subscription_id?: string | null;
    payment_plan_id?: string | null;
    /** THIS sale. `payment_plan_id` names the service's plan, not the sale. */
    booking_id?: string | null;
  }): Promise<boolean> {
    /*
     * ── NO SUBSCRIPTION AT ALL IS NOT THE SAME AS AN UNCERTAIN ONE ──────────
     *
     * This read `if (!stage.subscription_id) return false` — no subscription,
     * so assume the card will collect it. That is the fail-closed rule stated
     * above, and for a CARD plan it is right: a missing reference might still
     * be a live subscription, and invoicing it would bill the client twice.
     *
     * But a business can sell a plan with no card at all, where each period is
     * meant to be INVOICED when it falls due. Such a plan has no subscription
     * by construction, so this answered "the card will get it" about a plan
     * that has no card — the one case that most needs an invoice was the one
     * case guaranteed never to get one.
     *
     * Measured: of 38 later periods on invoice-based plans, 0 were ever
     * invoiced and 0 were ever paid, against 9 paid on card-based plans.
     *
     * So the absence is PROVED rather than assumed. A plan with no
     * subscription row of its own is invoice-based and must be billed; a plan
     * that HAS one, whose id merely did not reach this row, keeps the old
     * fail-closed answer. Where the plan cannot be identified at all there is
     * nothing to prove, and that also fails closed.
     */
    if (!stage.subscription_id) {
      if (!stage.payment_plan_id) return false;

      /*
       * ── ASKED PER SALE, BECAUSE `.maybeSingle()` MADE IT UNANSWERABLE ──────
       *
       * The question above is about THIS sale: is there a subscription
       * collecting THIS client's periods? It was asked of
       * `payment_plan_id` — which names the SERVICE's plan, not the sale — with
       * `.maybeSingle()`.
       *
       * A subscription row is written per sale. So the second time a service is
       * sold by card, that lookup matches two rows, `.maybeSingle()` fails with
       * "JSON object requested, multiple (or no) rows returned", and the catch
       * below answers `false` — leave the period alone. Permanently: every
       * later period of every invoice-based plan on that service is skipped on
       * every run, for ever, and the degradation is silent and one-way. The
       * busier the service, the sooner it starts.
       *
       * That is the whole of "the future payments are not getting charged".
       * Nothing is wrong at Stripe and nothing is wrong with the card: the
       * invoice that would have asked for the money is never raised.
       *
       * Measured 2026-11-08 by replaying this exact query against the three
       * stuck periods — bookings c6d50600, d11a212c and 051609a7, each period 2
       * of 2, due 1-3 Nov and still pending. All three threw. The two that DID
       * get billed (2cbeebf7, 30ed740a) are on a service whose plan has no
       * subscription rows at all, where the lookup returns empty rather than
       * failing. 16 rows on one of those plan templates, 2 on another.
       *
       * So: every row, no `.maybeSingle()`, and the multiplicity that broke it
       * is now the evidence used to answer. Fail-closed is preserved exactly
       * where it was earned — an unattached subscription might be this sale's.
       */
      try {
        const { data: rows, error } = await this.supabase
          .from('payment_plan_subscriptions')
          .select('id, booking_id')
          .eq('payment_plan_id', stage.payment_plan_id)
          .eq('user_id', stage.user_id);

        if (error) throw error;

        const subscriptions = rows ?? [];

        /* No subscription anywhere for this plan: nothing can ever charge it,
           so the period has to be asked for. Unless it is a card plan whose
           subscription can still be raised (money audit #2, below). */
        if (subscriptions.length === 0) return !(await this.cardPlanAwaitsItsSubscription(stage));

        /* This sale has its own: Stripe is taking it from the card. Invoicing
           it here is the double-billing this guard exists to prevent. */
        if (
          stage.booking_id &&
          subscriptions.some(row => row.booking_id === stage.booking_id)
        ) {
          return false;
        }

        /*
         * An UNATTACHED subscription cannot be ruled out. On a smart link the
         * client pays before the booking exists, so `booking_id` is null on the
         * row until the sale is linked — and that row may be this one.
         * `bindPlanSubscription` documents the window. Fail closed.
         */
        if (subscriptions.some(row => !row.booking_id)) return false;

        /*
         * NOT CONSULTED HERE: the status of a subscription found for this sale.
         *
         * The branch below, reached when the period names its subscription,
         * bills a period whose plan has STOPPED — that is the stranded-period
         * rule. This branch answers "skip" without asking, so the two are
         * asymmetric.
         *
         * Safe today because stopping a plan cancels its remaining periods, so
         * a stopped sale has no `pending` period for this scan to reach:
         * verified 2026-11-08, 0 pending periods under any stopped
         * subscription, and 0 periods of this exact shape. Deliberately left
         * alone rather than made symmetric, because the failure here is
         * double-billing — a cancelled row whose Stripe schedule is still live
         * would be invoiced for money the card is also taking. A path that
         * ever stops a plan WITHOUT cancelling its periods needs this branch to
         * check the status, and should bring the Connect-account check with it.
         */
        /*
         * Every subscription on this plan belongs to a DIFFERENT sale, so this
         * sale has none however many times the service has been sold by card:
         * it is invoice-based and its period must be asked for.
         *
         * Only when this sale can be named. With no `booking_id` there is
         * nothing to compare and nothing is proved, which fails closed.
         * And not while a card plan's subscription can still be raised
         * (money audit #2, below).
         */
        if (!stage.booking_id) return false;
        return !(await this.cardPlanAwaitsItsSubscription(stage));
      } catch (err) {
        logger.warn(
          { err, paymentPlanId: stage.payment_plan_id, bookingId: stage.booking_id },
          'Could not tell whether this plan has a subscription; leaving the period alone'
        );
        return false;
      }
    }

    try {
      const { data: plan, error } = await this.supabase
        .from('payment_plan_subscriptions')
        .select('status, cancel_reason')
        .eq('id', stage.subscription_id)
        .eq('user_id', stage.user_id)
        .maybeSingle();

      if (error) throw error;
      if (!plan) return false;

      /*
       * Stripe ended this plan and it is not clear why (money fix A-F3, owner
       * decision 2026-12-13; `lib/payments/planEndedAtStripe.ts`). The owner
       * may have meant to stop it, so its periods are neither invoiced nor
       * closed here: Needs-you asks her. "Keep billing" replaces this code
       * and the periods are invoiced from the next run; Stop plan closes them.
       */
      if (plan.cancel_reason === PLAN_ENDED_UNCLEAR) return false;

      // Stopped for good: nothing will be charged against it again.
      if (isPlanStopped(plan.status as string)) return true;

      /*
       * Still marked live, but with nowhere to charge. This is the business that
       * removed its payment account: Stripe cancels the subscription at its end
       * and this row is never told, so the status alone would say "active" for
       * ever.
       */
      const { data: account, error: accountError } = await stripeConnectRepository.findByUserId(
        stage.user_id
      );

      if (accountError) throw accountError;

      return !account?.stripe_account_id;
    } catch (err) {
      logger.warn(
        { err, subscriptionId: stage.subscription_id },
        'Could not tell whether the plan can still charge; leaving the period alone'
      );
      return false;
    }
  }

  /**
   * Is this a CARD plan whose subscription can still be raised, so its later
   * periods must wait for it rather than be invoiced? (Money audit #2.)
   *
   * ───────────────────────────────────────────────────────────────────────────
   * An owner-booked card plan has no subscription until the client pays
   * period 1: `raisePlanSubscription` creates it at that moment, for EVERY
   * period. The no-subscription branch above read "no subscription" as
   * "invoice-based" and invoiced period 2 when period 1 was late; paying then
   * raised the subscription and period 2 was charged twice (bookings 2cbeebf7
   * and 30ed740a held that pre-state).
   *
   * So a card plan waits, but ONLY while a subscription can still be raised:
   * period 1 is not paid, it names an invoice, and that invoice is neither
   * settled nor cancelled. `raisePlanSubscription` starts a plan only from
   * period 1's own unpaid invoice, so in every other case none can ever be
   * raised and the period is invoiced as before. Waiting there would strand
   * the plan's later periods for good.
   *
   * A failed read answers "wait", the fail-closed rule of the method that calls
   * this: an instalment nobody invoiced yet is visible in receivables; a client
   * charged twice is not. With no booking there is no sale to raise a
   * subscription for, so nothing waits.
   * ───────────────────────────────────────────────────────────────────────────
   */
  private async cardPlanAwaitsItsSubscription(stage: {
    user_id: string;
    payment_plan_id?: string | null;
    booking_id?: string | null;
  }): Promise<boolean> {
    if (!stage.booking_id || !stage.payment_plan_id) return false;

    try {
      const { data: booking, error: bookingError } = await schedulingBookingRepository.findById(
        stage.booking_id,
        stage.user_id
      );
      /* A row that no longer exists (PostgREST's `PGRST116` on `.single()`) is
         a quiet "not a card plan", as in `sendCheckFacts.ts`: an invoice plan
         whose booking or service row is gone keeps being invoiced as before.
         Any other error is a failed read and waits. */
      if (bookingError) {
        if (isNoRowError(bookingError)) return false;
        throw bookingError;
      }
      const serviceId = (booking as { service_id?: string | null } | null)?.service_id;
      if (!serviceId) return false;

      const { data: service, error: serviceError } = await schedulingServiceRepository.findById(
        serviceId,
        stage.user_id
      );
      if (serviceError) {
        if (isNoRowError(serviceError)) return false;
        throw serviceError;
      }
      if (!isCardPlanService(service)) return false;

      const { data: periods, error: periodsError } = await paymentPlanRepository.getInstallments(
        stage.payment_plan_id,
        stage.user_id,
        { bookingId: stage.booking_id }
      );
      if (periodsError) throw periodsError;

      /* `select('*')` returns `invoice_id`; the repository's row type predates
         the column, so it is named here rather than widened in a shared file. */
      const rows = (periods ?? []) as Array<{ installment_number: number; status: string; invoice_id?: string | null }>;
      const first = rows.find(p => p.installment_number === 1);
      if (!first || first.status === 'paid' || !first.invoice_id) return false;

      const { data: invoice, error: invoiceError } = await paymentInvoiceRepository.findSettlementStateById(
        first.invoice_id,
        stage.user_id
      );
      if (invoiceError) throw invoiceError;
      if (!invoice) return false;

      /* `paid_at` too: a webhook can stamp it before `status` moves, and
         `isSettledInvoice` reads it as settled on its own. Reading `status`
         alone would make later periods wait for a subscription that can never
         be raised (SA code review 1). */
      const stillOpen =
        !isSettledInvoice({ status: invoice.status, paid_at: invoice.paid_at }) && invoice.status !== 'cancelled';

      if (stillOpen) {
        logger.info(
          { bookingId: stage.booking_id, periodOneInvoiceId: first.invoice_id },
          'Card plan period 1 is still unpaid; later periods wait for its subscription instead of being invoiced'
        );
      }
      return stillOpen;
    } catch (err) {
      logger.warn(
        { err, bookingId: stage.booking_id, paymentPlanId: stage.payment_plan_id },
        'Could not tell whether this card plan can still raise its subscription; leaving the period alone'
      );
      return true;
    }
  }

  /** The date it is where the business is. */
  private async businessToday(userId: string): Promise<string> {
    return businessDateKey(new Date(), await this.businessZone(userId));
  }

  /**
   * Have we already written to this client about a debt inside the floor?
   *
   * ───────────────────────────────────────────────────────────────────────────
   * FAILS CLOSED, and that is the whole reason this is a helper rather than
   * three lines at each call site. A history we cannot read is precisely when a
   * duplicate is most likely, so an unreadable answer must mean "do not send",
   * never "nothing found". Returning a boolean and logging the error would make
   * the safe case indistinguishable from the silent one.
   *
   * `contactId` may be null on an ad-hoc invoice carrying an address and no CRM
   * row. That is not a client we can reason about, so the caller keeps its own
   * per-item check and this abstains rather than suppressing every other
   * such invoice on the account — keying them all on `null` would.
   * ───────────────────────────────────────────────────────────────────────────
   */
  /*
   * NO LONGER CALLED by the overdue scan (2026-12-09). It skipped every other
   * item of a client written to inside 24 hours, and a skipped step was lost for
   * good (INV-00034). The one spacing rule is now the pre-send gate's, atomic
   * per client. Kept for its fail-closed reasoning; delete with SA's nod.
   */
  private async wroteToClientRecently(
    contactId: string | null | undefined,
    reminderType: string,
    sinceMs: number
  ): Promise<'yes' | 'no' | 'unreadable' | 'no-client'> {
    if (!contactId) return 'no-client';

    const { data, error } = await this.reminderRepo.findRecentByContact(
      contactId,
      reminderType,
      new Date(Date.now() - sinceMs).toISOString(),
      INBOX_STATUSES
    );

    if (error || data === null) return 'unreadable';

    return data.length > 0 ? 'yes' : 'no';
  }

  /**
   * Whether it is a decent hour to write to this business's clients.
   *
   * A window rather than an exact hour, for the reason the daily briefing uses
   * one: Vercel crons drift and can be skipped, and an exact test would cost a
   * business a whole day of chasing. Re-entry is free because
   * `findRecentByInvoice` already refuses a second reminder inside 24 hours.
   */
  private async isSendHour(userId: string): Promise<boolean> {
    const { hour } = businessClock(new Date(), await this.businessZone(userId));
    return hour >= SEND_WINDOW_START && hour < SEND_WINDOW_END;
  }

  async getUserReminderConfig(userId: string): Promise<ReminderConfig> {
    try {
      const { data: profile } = await this.supabase
        .from('business_profiles')
        .select('payment_reminder_enabled, payment_reminder_days_before, payment_overdue_reminder_days, payment_reminder_channels, chase_invoices_enabled')
        .eq('user_id', userId)
        .single();

      if (profile) {
        return {
          enabled: profile.payment_reminder_enabled ?? DEFAULT_REMINDER_CONFIG.enabled,
          /*
           * A stored list is authoritative: a future owner setting would write
           * these columns, and the owner's own choice beats the platform's.
           * EMPTY falls back too, as `overdueMilestones` already treats it; with
           * `||` an empty array was truthy and meant "never remind". The column
           * defaults equal the module defaults since 20261157, and the guard
           * `reminderScheduleIsOneSchedule` holds them together.
           */
          daysBefore: profile.payment_reminder_days_before?.length
            ? profile.payment_reminder_days_before
            : DEFAULT_REMINDER_CONFIG.daysBefore,
          overdueDays: profile.payment_overdue_reminder_days?.length
            ? profile.payment_overdue_reminder_days
            : DEFAULT_REMINDER_CONFIG.overdueDays,
          channels: profile.payment_reminder_channels || DEFAULT_REMINDER_CONFIG.channels,
          defaultChannel: (profile.payment_reminder_channels?.[0] as ReminderChannel) || DEFAULT_REMINDER_CONFIG.defaultChannel,
          // `?? false` rather than `?? default`: an absent column is not consent.
          chaseOverdue: profile.chase_invoices_enabled ?? false
        };
      }

      return DEFAULT_REMINDER_CONFIG;
    } catch (error) {
      logger.warn({ err: error, userId }, 'Failed to get user reminder config, using defaults');
      return DEFAULT_REMINDER_CONFIG;
    }
  }

  /**
   * Update user's reminder configuration
   */
  async updateUserReminderConfig(
    userId: string,
    config: Partial<ReminderConfig>
  ): Promise<PaymentReminderServiceResult<ReminderConfig>> {
    try {
      const updates: Record<string, unknown> = {};

      if (config.enabled !== undefined) {
        updates.payment_reminder_enabled = config.enabled;
      }
      if (config.daysBefore !== undefined) {
        updates.payment_reminder_days_before = config.daysBefore;
      }
      if (config.overdueDays !== undefined) {
        updates.payment_overdue_reminder_days = config.overdueDays;
      }
      if (config.channels !== undefined) {
        updates.payment_reminder_channels = config.channels;
      }

      await this.supabase
        .from('business_profiles')
        .update(updates)
        .eq('user_id', userId);

      const newConfig = await this.getUserReminderConfig(userId);
      return { data: newConfig, error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to update reminder config');
      return { data: null, error: error as Error };
    }
  }

  // ==================== QUERIES ====================

  /**
   * Get reminders for an entity
   */
  async getReminders(
    userId: string,
    options: {
      invoiceId?: string;
      installmentId?: string;
      contactId?: string;
      status?: ReminderStatus;
      limit?: number;
      offset?: number;
    } = {}
  ): Promise<PaymentReminderServiceResult<PaymentReminder[]>> {
    try {
      const { data, error } = await this.reminderRepo.list(userId, options);

      if (error) throw error;

      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, userId, options }, 'Failed to get reminders');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Raise the invoice for every dated plan stage that has come due.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE HALF OF A QUOTED PLAN THAT NOTHING BILLED.
   *
   * A quote billed in instalments names a count and a period, so acceptance
   * fixes every date. `ProposalAcceptanceService` raised the invoice for stage 1
   * and left a comment saying "the rest are raised as they fall due" — nothing
   * did. What happened instead is the worst available outcome: `processOverdueItems`
   * below found the stage late, flipped it to `overdue` and chased the client for
   * it, and because a stage carries no invoice number and no pay link, the email
   * asked for money with a blank invoice number and no button to pay it.
   *
   * Billing the stage is what makes that unreachable rather than what suppresses
   * it: once the invoice exists the stage is `billed` with an `invoice_id`, so the
   * `status = 'pending'` scan no longer matches it, and the chasing happens
   * through the invoice — which knows its own number and where to pay.
   *
   * RUN BEFORE `processOverdueItems`, for the same reason the scan runs before the
   * sender: a stage billed on this pass should be reminded on this pass.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * WHY IT IS SAFE TO RE-ENTER.
   *
   * `billStage` claims each row with a conditional UPDATE the database permits
   * exactly once, so an overlapping cron, a retried invocation and a manual click
   * all reach the same row and only the first raises an invoice. Billing twice is
   * the one failure here that reaches a client, so the guard is not incidental.
   *
   * `trigger: 'date'` is passed through to that claim: a milestone waiting on the
   * owner must never be billed by a clock.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async billDueDatedStages(): Promise<{ billed: number; skipped: number; failed: number }> {
    const stats = { billed: 0, skipped: 0, failed: 0 };

    try {
      /*
       * Over-select by a day and decide per business, exactly as the overdue scan
       * does: `due_date` is a date-only column and the calendar that matters is
       * the one the business keeps, not UTC's.
       */
      const scanBound = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];

      const { data: due, error } = await this.supabase
        .from('payment_plan_installments')
        /* `payment_plan_id` so `planCanNoLongerCharge` can tell an
           INVOICE-BASED plan — one with no subscription anywhere — from a card
           plan whose subscription id simply did not reach this row. */
        /* `booking_id` identifies the SALE, which is what the subscription
           question is really about — see `planCanNoLongerCharge`. Without it
           that check cannot tell this sale's subscription from another sale's
           of the same service. */
        .select(
          'id, user_id, contact_id, due_date, proposal_id, subscription_id, payment_plan_id, booking_id'
        )
        /*
         * ── `overdue` BELONGS HERE, AND IT IS A RECOVERY RATHER THAN A WIDENING
         *
         * A period reaches `overdue` only with an invoice behind it: the flip in
         * `processOverdueItems` carries `.not('invoice_id','is',null)`, because
         * "a period nobody has invoiced is not late, it is unasked".
         *
         * One thing ignored that rule. `update_overdue_installments()`, a
         * SECURITY DEFINER function with no invoice test and no `user_id`
         * predicate, stamped every tenant's past-due period `overdue` — and a
         * stamped period was then stranded in both directions: this scan would
         * not bill it (`status = 'pending'`) and the invoice chaser could not
         * chase it (no invoice). Measured on production 2026-11-24: three such
         * periods, 1,300 ILS, owed since October, chased by nothing while still
         * raising a weekly card for the owner.
         *
         * Migration 20261133 drops that function, so nothing can create the
         * state again. This reads `overdue` anyway, because a row already in it
         * must be recoverable rather than stuck for ever, and because being
         * unbillable is not a state any future path should be able to wedge a
         * period into permanently.
         *
         * It cannot double-bill: `invoice_id IS NULL` below is required, so a
         * period that already has an invoice is never selected here whatever
         * its status says.
         *
         * NOTE: the CHASER's own instalment scan stays `pending`-only, and
         * `planSurfaces.guard.test.ts` pins that. Billing an unasked period and
         * chasing a late one are different acts: an `overdue` row has an
         * invoice, so the invoice pass already chases it, and reading it there
         * too would ask one client twice for one period.
         */
        .in('status', ['pending', 'overdue'])
        .eq('trigger', 'date')
        .is('invoice_id', null)
        /*
         * Quote-derived stages, plus plan periods nothing can charge any more.
         *
         * ───────────────────────────────────────────────────────────────────────
         * `proposal_id` separates a quote-derived stage from one projected by
         * `bindPlanSubscription`, and the projected ones were excluded outright
         * because STRIPE collects each period — raising an invoice would bill
         * the client a second time for money already being taken from their
         * card.
         *
         * That reason expires with the subscription. A business that leaves
         * Stripe (commonly to stop paying the percentage) has periods its client
         * still owes and no way left to collect them: the card cannot be
         * charged, and this scan skipped them for ever. They sat `pending` in
         * receivables as income that could never arrive, and closing them would
         * have written off money genuinely owed.
         *
         * So a projected period is included once its plan is provably dead —
         * checked per row below, never assumed from the absence of a reference.
         * ───────────────────────────────────────────────────────────────────────
         */
        .lte('due_date', scanBound)
        .order('due_date', { ascending: true })
        .limit(100);

      if (error) throw error;

      for (const stage of due || []) {
        /*
         * The terms are not consulted here.
         *
         * The invoice's due date is the STAGE's own: the quote promised the money
         * on that day, and adding the terms again at billing time would push
         * every date later than the client agreed to. The terms already decided
         * stage 1, and the cadence stepped from there.
         *
         * So the bill is raised ON the due date rather than ahead of it. An
         * `upcoming_due` reminder for a date that is already here is correctly
         * skipped by `scheduleInvoiceReminders`, and `due_today` still fires.
         */
        /*
         * A period Stripe is still charging must NEVER be invoiced.
         *
         * ───────────────────────────────────────────────────────────────────────
         * This is the guard the old `proposal_id` filter provided bluntly, now
         * asked properly: a projected plan period is billable only when the plan
         * behind it can no longer charge the card. Anything less exact and a
         * client pays twice — once on their card and once on an invoice — which
         * is the worst outcome available here.
         *
         * A quote-derived stage (`proposal_id` set) was always invoiced and is
         * unaffected. Anything else must prove its plan is dead.
         * ───────────────────────────────────────────────────────────────────────
         */
        if (!stage.proposal_id && !(await this.planCanNoLongerCharge(stage))) {
          stats.skipped++;
          continue;
        }

        const today = await this.businessToday(stage.user_id);
        if ((stage.due_date as string) > today) {
          stats.skipped++;
          continue;
        }

        /*
         * Imported here, not at the top of the file.
         *
         * `PaymentStageBillingService` reaches `InvoiceDeliveryService`, which
         * pulls in the PDF renderer — an ES-module package Jest cannot transform.
         * A static import made this whole module unloadable in any test that only
         * wanted a pure helper out of it, and took `proposalSplit.test.ts` down
         * with it. The cost of deferring it is one dynamic import per cron run.
         */
        const { billStage } = await import('@/lib/services/PaymentStageBillingService');

        const result = await billStage(stage.id as string, stage.user_id as string, {
          expectTrigger: 'date',
          dueDate: stage.due_date as string,
          auditAction: 'PAYMENT_PLAN_STAGE_BILLED',
        });

        /* Includes a period Stripe already billed: `billStage` joins that bill
           to the period instead of raising a second one (planPeriodBill.ts). */
        if (result.failure === 'already_done') {
          stats.skipped++;
          continue;
        }

        if (result.failure || !result.invoiceId) {
          stats.failed++;
          continue;
        }

        stats.billed++;

        /*
         * The reminders the stage could never have. This is the sibling that
         * works: it carries the invoice, so the email it eventually sends has a
         * number on it and a way to pay.
         */
        if (stage.contact_id) {
          await this.scheduleInvoiceReminders(
            stage.user_id as string,
            result.invoiceId,
            stage.contact_id as string,
            stage.due_date as string
          ).catch(err =>
            logger.warn(
              { err, invoiceId: result.invoiceId },
              'Stage billed but its reminders could not be scheduled'
            )
          );
        }
      }

      logger.info(stats, 'Billed the plan stages that came due');
      return stats;
    } catch (error) {
      logger.error({ err: error }, 'Could not bill the stages that came due');
      return stats;
    }
  }
}

// Singleton export
import { supabaseServer } from '@/lib/supabaseServer';
import { recordEmailSend } from '@/lib/notifications/recordEmailSend';
export const paymentReminderService = new PaymentReminderService(supabaseServer);
