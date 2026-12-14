/**
 * GET /api/business-os/stats - Get Business OS dashboard statistics
 * Returns capability activation status and stats for each capability
 */

import { NextRequest, NextResponse } from 'next/server';
import { isLatePeriod } from '@/lib/payments/moneyItems';
import { CLIENT_STAGE_TYPES, ACTIVE_PIPELINE_TYPES } from '@/lib/crm/StageTypeUtils';
import { publicSiteUrl } from '@/lib/utils/origins';
import { resolvePaymentCollectionCapability } from '@/lib/payments/stripeAccountContext';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import {
  computeStageFlow,
  computeEntryCohort,
  daysInStage,
  parseStageMoveFromEvent,
  TERMINAL_STAGE_TYPES as JOURNEY_TERMINAL_TYPES,
  waitBuckets,
  type CensusRow,
  type StageRank,
} from '@/lib/business-os/insight/stageFlow';
import { crmActivityRepository } from '@/lib/repositories/CRMActivityRepository';
import { userPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';
import { BOOKING_LINK_ACTIVITY } from '@/lib/services/LeadBookingLinkService';
import { createLogger } from '@/lib/logger';
import { supabaseServer } from '@/lib/supabaseServer';
import { DISPATCHED_EMAIL_STATUSES } from '@/lib/business-os/emailSendStatus';
/*
 * Appointments and booked value are asked for rather than queried here.
 *
 * Both answers changed shape when a package became one booking with N meetings
 * and quote-sold work moved its price onto the proposal. Each is a rule with
 * traps in it — a NULL `start_time`, a superseded `moved` attempt, an accepted
 * proposal that also has invoices — and this file had eleven booking queries
 * that each would have had to learn them separately.
 */
import {
  appointmentsInRange,
  upcomingAppointments,
  appointmentOutcomes,
} from '@/lib/scheduling/appointmentFacts';
import { bookedValueInRange } from '@/lib/business-os/reports/bookedValue';
import { selfArrivedContactsSince, clientsWhoBookedSince } from '@/lib/business-os/reports/weekFunnel';
import { abandonedContactCount } from '@/lib/business-os/reports/abandonedContacts';
import { WebsiteAnalyticsRepository } from '@/lib/repositories/WebsiteAnalyticsRepository';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { intakeRepository } from '@/lib/repositories/IntakeRepository';
import { intakeFormRepository } from '@/lib/repositories/IntakeFormRepository';
import {
  grossRevenue,
  netRevenue,
  processorFees,
  revenueByCurrency,
} from '@/lib/payments/revenueMath';
import { channelConnectionRepository } from '@/lib/repositories/ChannelConnectionRepository';
import {
  isBusinessProfileComplete,
  missingProfileFields,
  isInvoicingComplete,
  missingInvoiceFields,
  isThemeCustomized,
  type ProfileField,
  type InvoiceField,
} from '@/lib/business-os/setup/profileReadiness';
import { cancelledMoneyOf, cancelledPlanMoneyOf } from '@/lib/payments/moneyItems';
import { UNATTRIBUTED_SERVICE_ID } from '@/lib/business-os/reports/constants';
import { resolveCapabilityKeys } from '@/lib/business-os/businessShape.server';

const logger = createLogger({ module: 'BusinessOSStatsAPI' });

/**
 * Reporting window. Defaults to `month` (30 days), which is the window this
 * route has always used — callers that omit the param, such as the dashboard,
 * get exactly the numbers they got before.
 *
 * The `*_30d` field names in the response are kept for compatibility; they now
 * mean "current period" rather than literally 30 days.
 */
const statsQuerySchema = z.object({
  period: z.enum(['week', 'month', 'year', 'all']).default('month')
});

const PERIOD_DAYS: Record<'week' | 'month' | 'year', number> = {
  week: 7,
  month: 30,
  year: 365
};

interface PipelineStageCount {
  stage_key: string;
  stage_label: string;
  color: string;
  /**
   * `crm_pipeline_stages.stage_type` — one of lead / prospect / client /
   * past_client, whatever the business has named the stage.
   *
   * Sent because the map cannot otherwise tell an end of the journey from a
   * step along it. Without it the connector out of the last stage reports
   * "nobody became a past client" as a drop-off, and the label alone cannot
   * say, since every business writes its own.
   */
  stage_type?: string | null;
  /** How many contacts sit at this stage RIGHT NOW. A queue length. */
  count: number;
  /**
   * What happened to the people who reached this stage — a flow, not a queue.
   *
   * `count` cannot answer whether a stage leaks. Twenty people in Lead and three
   * in Consultation is not a 15% conversion rate; it is seventeen people who
   * have not moved YET, and everyone who already passed through is counted in
   * neither. The funnel map drew its connectors from that ratio and called the
   * difference "dropped off".
   *
   * These come from recorded stage changes instead: of everyone who arrived
   * here and has had time to move on, how many did. Absent when the business
   * has no stage history to read.
   */
  arrived?: number;
  moved_on?: number;
  stuck?: number;
  /**
   * How long the people at this stage have been standing there.
   *
   * A SHAPE, NOT A LIST. This carried the five longest-waiting names first, and
   * names turned out to be the wrong answer: the card that renders them has no
   * per-contact action on it, so a list of people is a preview with nothing to
   * press. At fifty it is worse than nothing, because five of fifty reads as
   * all of them.
   *
   * Aging buckets answer what the card is actually for — is this stage stuck,
   * and how badly — and they do it in the same space whether the stage holds
   * six people or six hundred. One name survives, the oldest, because it is the
   * single contact an owner would open first and the only one worth naming.
   *
   * `days` is measured from `stage_entered_at`, which is set on every row, and
   * is time at THIS stage rather than age of the contact. A lead created a year
   * ago and moved here yesterday has waited a day.
   */
  waiting?: {
    /** Everyone at this stage, named or not. */
    total: number;
    over30: number;
    /** 14 up to 30 days. */
    over14: number;
    /** Under 14 days — not yet stuck by the detector's own threshold. */
    recent: number;
    oldest?: { id: string; name: string; days: number };
  };
  /**
   * The people at this stage, longest wait first, for the journey card's list.
   *
   * Only on stages someone can be WAITING in (not client, past client, lost or
   * archived), capped at `JOURNEY_PEOPLE_CAP`. `waiting.total` stays the real
   * count, so a card can say "and N more" rather than imply the list is all.
   *
   * `sent` is a booking link (or its one reminder) already sent to them since
   * they entered this stage, by the owner or by the automatic chaser. It is
   * what lets the card stop raising someone the owner has already handled.
   */
  people?: Array<JourneyPersonRow>;
  /**
   * Only on the FIRST stage: what became of everyone who reached it in the
   * last 60 days, partitioned by where they are now (`computeEntryCohort`).
   * The parts sum to `arrived`. `still_waiting_people` is the card's marker
   * (capped like `people`); `still_waiting_wait` buckets ALL of them, so the
   * marker's wait bar sums to `still_waiting` even past the cap.
   */
  cohort?: {
    arrived: number;
    became_clients: number;
    on_the_way: number;
    still_waiting: number;
    too_new: number;
    left: number;
    direct_to_client: number;
    has_stages_between: boolean;
    still_waiting_people: Array<JourneyPersonRow>;
    still_waiting_wait: { recent: number; over14: number; over30: number };
  };
}

/**
 * One person on the journey card. `sent` is since entering the current stage
 * (the handled label); `invited_ever` / `reminded_ever` are the service's
 * per-contact claims, whatever the stage (what the button may still send).
 */
interface JourneyPersonRow {
  id: string;
  name: string;
  days: number;
  sent?: 'invite' | 'reminder';
  invited_ever?: boolean;
  reminded_ever?: boolean;
}

/** Most names one stage sends to the journey card. */
const JOURNEY_PEOPLE_CAP = 50;

/*
 * The aging thresholds, in days.
 *
 * 14 is deliberately the figure `conv_pipeline_stuck` fires on, so the funnel
 * card and the alerts cannot disagree about what counts as stuck.
 */
const STUCK_DAYS = 14;
const LONG_STUCK_DAYS = 30;

/**
 * Most stage-history rows one request will read, for 60 days of one business.
 *
 * A cohort read past this point is not a smaller cohort, it is a wrong one, so
 * reaching it is logged rather than absorbed.
 */
const STAGE_EVENT_CAP = 5000;

/** One read's worth of stage history: the 1,000-row ceiling (FF1-R1). */
const STAGE_EVENT_PAGE = 1000;

/**
 * What the onboarding chat decided about how this business runs.
 *
 * Written to the profile at signup and, until now, read by almost nothing —
 * which is why the dashboard asked every business the same nine setup questions
 * regardless of what it had already been told.
 */
interface BusinessShapeStats {
  /**
   * Payment plans defined on services.
   *
   * 'automatic' means at least one charges by itself, which runs as a Stripe
   * subscription schedule on the connected account — so the processor stops
   * being optional whatever the business said about how it usually takes money.
   */
  plans: 'none' | 'manual' | 'automatic';
  payment_mode: string | null;
  /** The explicit answer, once the chat starts asking how money is collected. */
  collection_method: string | null;
  online_presence_mode: string | null;
  /**
   * The two answers `online_presence_mode` cannot hold.
   *
   * It records only what WE are asked to build, so a business keeping its own
   * site and one with no web presence at all both carry `booking_only`. The
   * readiness card needs them apart: one can be offered the agent that reads
   * enquiry email, the other cannot, having no site to send any.
   *
   * Null on both means never established, and the card is built to wait on
   * that rather than guess a direction.
   */
  has_own_website: boolean | null;
  leads_arrive_by_email: boolean | null;
  has_priced_services: boolean;
}

interface CapabilityStats {
  /** The three answers that decide what this business has to configure. */
  business_shape: BusinessShapeStats;
  website: {
    status: 'active' | 'inactive';
    visitors_30d: number;
    bookings_30d: number;
    page_count: number;
    wants_website: boolean;
    has_live_pages: boolean;
    /** Live pages split by kind, and active smart links. */
    live_website_count?: number;
    live_landing_count?: number;
    smart_links_count?: number;
    /** Built and unpublished — "publish" rather than "create". */
    draft_website_count?: number;
    draft_landing_count?: number;
    /**
     * A client has some way to reach and book: a published site, a landing
     * page, or a smart link. Any one of them will do — which is the whole
     * point, since a business can sell without ever building a website.
     */
    is_reachable: boolean;
    has_smart_links: boolean;
    /**
     * The business has chosen its own colours and fonts, rather than sitting on
     * the platform's. Not only a website concern: the same theme is drawn on
     * the invoice PDF and every transactional email.
     */
    theme_customized: boolean;
    url?: string;
    draft_page_id?: string; // For quick publish from dashboard
    // Detailed breakdown
    visitors_7d: number;
    visitors_today: number;
    form_submissions_30d: number;
    // Milestone data
    first_visitor_date?: string;
    first_visitor_source?: string;
  };
  crm: {
    status: 'active' | 'inactive';
    total_contacts: number;
    new_this_week: number;
    /** New this week AND came by themselves: not added by the owner or an agent. */
    self_arrived_this_week: number;
    became_clients_this_week: number;
    went_quiet: number;
    pipeline_stages: PipelineStageCount[];
    // Detailed breakdown
    contacts_by_source: { source: string; count: number }[];
    active_leads: number;
    active_clients: number;
    // Milestone data
    first_contact_date?: string;
    first_response_time?: string;
  };
  scheduling: {
    status: 'active' | 'inactive';
    bookings_30d: number;
    upcoming_count: number;
    /** Open meetings starting in the next 7 days. */
    appointments_next_7d: number;
    services_count: number;
    active_services_count: number;
    /** Services a client picks a time for — decides whether hours are needed. */
    scheduled_services_count: number;
    /**
     * Priced services collected by card at booking — decides whether Stripe is
     * needed. DRAFTS INCLUDED, unlike the two counts above: see the query.
     */
    online_services_count: number;
    /** Priced services billed afterwards — decides whether bank details are needed. Drafts included. */
    invoiced_services_count: number;
    /** Everything in the catalogue, published or not — what the two counts above are drawn from. */
    catalogue_services_count: number;
    /** Names of active services with no description — the website cannot describe them. */
    services_without_description: string[];
    open_days_count: number;
    stripe_connected: boolean;
    calendar_synced: boolean;
    calendar_provider: 'google_calendar' | 'outlook' | null;
    intake_enabled: boolean;
    /**
     * A form exists but nobody has approved it.
     *
     * The state every business lands in the moment onboarding writes their
     * intake, and the one the readiness card has to act on: `intake_enabled`
     * alone cannot tell "never set up" from "written, waiting to be read", and
     * those need different sentences.
     */
    intake_draft_pending: boolean;
    /**
     * A form exists and has been approved — regardless of the on/off switch.
     *
     * Separate from `intake_enabled`, which also asks whether the business
     * currently wants it. Without the distinction, a business that set intake
     * up and deliberately switched it off was told to "set up your intake" —
     * sent back to finish work it had finished and chosen to pause.
     */
    intake_published: boolean;
    // Weekly comparison
    bookings_this_week: number;
    bookings_last_week: number;
    /**
     * Bookings PLACED in the last 7 days, cancellations excluded.
     *
     * Distinct from `bookings_this_week`, which is dated by `start_time` and
     * has no upper bound — so it counts every appointment already on the books
     * for any future date, and cannot answer "how many people booked this
     * week". Dated by `created_at`, exactly like `booked_value_this_week`, so
     * the count and the value describe the same set of bookings.
     */
    bookings_placed_this_week: number;
    /** The same bookings counted by client: nine appointments for one client is 1. */
    clients_booked_this_week: number;
    // Detailed breakdown
    confirmed_30d: number;
    completed_30d: number;
    cancelled_30d: number;
    no_show_30d: number;
    /** Missed appointments a later one stands in for. */
    no_show_made_up_30d: number;
    /** Missed appointments still waiting on somebody — the real outstanding work. */
    no_show_outstanding_30d: number;
    total_revenue_30d: number;
    // Booked (ordered) value, paid or not
    booked_value_this_week: number;
    booked_value_last_week: number;
    /** The PRIMARY currency's total, never a sum across currencies. */
    booked_value_period: number;
    booked_value_by_currency: { currency: string; value: number }[];
    /** What `booked_value_period` is denominated in; null when nothing was booked. */
    booked_value_currency: string | null;
    // Revenue by service
    service_revenue: {
      service_id: string;
      service_name: string;
      revenue: number;
      /** Money ROWS behind the revenue: transactions plus unsettled invoices. */
      count: number;
      /** How many times it was BOOKED in the period, cancellations excluded. */
      booked: number;
      /** Written off against this service in the period, by `cancelledMoneyOf`. */
      lost: number;
      /**
       * Money that came BACK out of this service in the period.
       *
       * Already netted off `revenue` — the two are not added together — and
       * reported in its own right because a service earning 2,000 and
       * refunding 1,000 reads identically to one that earned 1,000 and
       * refunded nothing, and those are different businesses.
       *
       * Summed from the same `refunded_amount` the revenue line subtracts, so
       * the column and the figure beside it can never disagree.
       */
      refunded: number;
    }[];
    // Milestone data
    first_booking_date?: string;
    // Note: first_booking_amount removed - total_amount no longer on scheduling_bookings
  };
  /**
   * The two readiness steps that live in user settings. Absent — not false —
   * when the fields could not be read, so the dashboard can tell "not done"
   * apart from "not known" and omit the chips rather than nag wrongly.
   */
  profile_readiness?: {
    profile_complete: boolean;
    invoicing_complete: boolean;
    profile_missing: ProfileField[];
    invoicing_missing: InvoiceField[];
  };
  /** Connected social/analytics accounts. Null per platform = not connected. */
  channels: Record<
    'meta' | 'instagram' | 'google_analytics' | 'google_business_profile',
    { account_name: string | null; is_backfilling: boolean; needs_reconnect: boolean } | null
  >;
  payments: {
    status: 'active' | 'inactive';
    revenue_30d: number;
    /** Collected before refunds, over the reporting period. */
    gross_revenue_30d: number;
    /** Refunds ISSUED in the period, from the ledger — not refunds of this period's sales. */
    refunds_amount_30d: number;
    /** gross − refunds. */
    net_revenue_30d: number;
    /** What the processor kept out of the period's payments. */
    processor_fees_30d: number;
    /** How many of the period's payments the fee is known for, and for how many it is not. */
    processor_fees_known: number;
    processor_fees_unknown: number;
    /** Fees paid to collect money that was later refunded. Never returned. */
    refund_fees_kept_30d?: number;
    /** gross − refunds − fees. The figure that matches what the bank saw. */
    banked_revenue_30d: number;
    /** The currency every total in this block is denominated in. */
    primary_currency?: string | null;
    /**
     * The same figures per currency.
     *
     * The flat numbers add every currency together, as this endpoint always
     * has. This is the breakdown that does not.
     */
    revenue_by_currency: {
      currency: string;
      gross: number;
      refunds: number;
      net: number;
      refunds_issued: number;
    }[];
    revenue_paid_30d: number;
    revenue_owed_30d: number;
    /**
     * Money quoted and still undecided: proposals at 'sent' or 'viewed'.
     *
     * Drafts are excluded — never shown to a client, so nothing is waiting on
     * one. All time, like the write-off figures, because a quote does not stop
     * being open on day 31.
     */
    open_proposals_amount: number;
    open_proposals_count: number;
    /** Unpaid plan installments — owed money that is not an invoice. */
    plan_owed_amount: number;
    plan_pending_count: number;
    /** Revenue by origin, each payment counted once; these sum to revenue_30d. */
    source_direct_amount: number;
    source_direct_count: number;
    source_invoices_paid: number;
    source_invoices_outstanding: number;
    source_plans_paid: number;
    source_plans_outstanding: number;
    // Revenue breakdown by source
    transactions_revenue_30d: number;
    invoices_paid_amount_30d: number;
    pending_invoices: number;
    pending_invoices_amount: number;
    // Weekly comparison
    revenue_this_week: number;
    revenue_last_week: number;
    /**
     * Payments RECEIVED in the last 7 days, de-duplicated the same way
     * `revenue_this_week` is — an invoice settled by a transaction counts once.
     * The count that goes with that sum.
     */
    payments_received_this_week: number;
    // Detailed breakdown
    successful_transactions_30d: number;
    /** Charges accepted, whatever happened to the money afterwards. */
    charged_transactions_30d?: number;
    failed_transactions_30d: number;
    refunded_30d: number;
    /**
     * Money billed or agreed and then called off, all-time, net of refunds.
     *
     * NOT `cancelled_30d` — that one is a count of cancelled BOOKINGS and lives
     * under `scheduling`. Two different things, and naming them alike once
     * already made them read as one.
     */
    lost_potential_amount: number;
    /** How many cancelled invoices and stopped plan phases make up that sum. */
    lost_potential_count: number;
    /** Cancelled invoices, and cancelled plan periods carrying no invoice. */
    lost_potential_invoice_count: number;
    lost_potential_plan_count: number;
    /** What those bare plan periods are worth. Invisible to the orders list. */
    lost_potential_plan_amount: number;
    invoices_sent_30d: number;
    invoices_paid_30d: number;
    invoices_overdue: number;
    invoices_overdue_amount: number;
    /** Of `invoices_overdue`: how many are invoices, and how many plan stages. */
    invoices_overdue_invoice_count: number;
    invoices_overdue_plan_count: number;
    average_invoice_amount: number;
  };
  email_automation: {
    status: 'active' | 'inactive';
    emails_sent_30d: number;
    active_sequences: number;
  };
  campaigns: {
    status: 'active' | 'inactive';
    active_campaigns: number;
    leads_30d: number;
  };
  automation_engine: {
    status: 'active' | 'inactive';
    workflows_count: number;
    executions_30d: number;
  };
}

export async function GET(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    // 1. Authenticate
    const user = await getUser();
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // 2. Validate input
    const parsedQuery = statsQuerySchema.safeParse({
      period: request.nextUrl.searchParams.get('period') ?? undefined
    });
    if (!parsedQuery.success) {
      return NextResponse.json(
        { success: false, error: 'Invalid period. Expected week, month, year or all.' },
        { status: 400 }
      );
    }
    const { period } = parsedQuery.data;

    requestLogger.info({ userId: user.id, period }, 'Fetching Business OS stats');

    /*
     * The overdue stamp is the cron's job, not this request's.
     *
     * This ran `markOverdueInvoices` — an UPDATE over `payment_invoices` — on
     * every dashboard load, serially, ahead of the fifty-odd reads below it.
     * A GET that writes, once per page view, per business.
     *
     * It was also actively harmful. `PaymentReminderService.processOverdueItems`
     * scanned for `status = 'sent'`, so an invoice this restamped 'overdue'
     * dropped out of the reminder scan: opening your dashboard before the 08:00
     * cron meant your client never got the overdue reminder. That scan now reads
     * both statuses, and `/api/cron/payment-reminders` does the stamping.
     *
     * What this costs: an invoice falling due is marked at the next daily run
     * rather than the next page load, so the count below can lag by up to a day.
     * The reminder it drives is daily anyway.
     */

    // 3. Calculate date ranges
    const now = new Date();
    // Reporting window. 'all' uses the epoch rather than dropping the filter, so
    // every query below keeps the same shape instead of branching 13 times.
    const periodStart = period === 'all'
      ? new Date(0).toISOString()
      : new Date(now.getTime() - PERIOD_DAYS[period] * 24 * 60 * 60 * 1000).toISOString();
    // Week-over-week comparison is independent of the selected period — it always
    // compares the last 7 days with the 7 before that.
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const fourteenDaysAgoDate = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();

    /*
     * 4. What this account has — derived from its own catalogue.
     *
     * This was a straight read of `user_capabilities`, which is the same rows
     * the navigation used to read and disagreed with: a sweep granted nearly
     * everything to everyone, so a dashboard card could say a capability was
     * active for a business that had no use for it. `resolveCapabilityKeys` is
     * the one answer, shared with `/api/capabilities` and the chat gate — see
     * `lib/business-os/businessShape`.
     */
    /*
     * Started here, awaited AFTER the batch below.
     *
     * It was awaited on this line, which put three sequential queries in front
     * of a parallel batch of forty — about 200ms of pure wall-clock on the
     * slowest request the dashboard makes, spent waiting rather than working.
     * A promise held and awaited later costs nothing: it runs alongside
     * everything else and is already settled by the time anything reads it.
     */
    const capabilityKeysPromise = resolveCapabilityKeys(user.id).catch(err => {
      // Handled HERE rather than at the await, so a rejection that lands while
      // the batch is still running has a handler attached the whole time — an
      // unawaited rejected promise is an unhandled-rejection warning, and in
      // this route it would also take down a response that is forty other
      // queries' worth of correct.
      requestLogger.warn({ err, userId: user.id }, 'Could not resolve capabilities');
      return [] as string[];
    });

    // 5. Fetch pipeline stages for the user
    const { data: pipelineStages } = await supabaseServer
      .from('crm_pipeline_stages')
      .select('stage_key, stage_label, color, position, stage_type')
      .eq('user_id', user.id)
      .order('position', { ascending: true });

    /*
     * WHICH STAGES MEAN "CLIENT" AND "STILL IN THE PIPELINE" — FROM THE
     * BUSINESS'S OWN PIPELINE, NOT FROM A LIST OF ENGLISH WORDS.
     *
     * ───────────────────────────────────────────────────────────────────────
     * These two counts matched hardcoded stage KEYS: `stage ilike '%client%'`
     * for clients, and a list of eight English words for leads. Pipeline stages
     * are configured per vertical and the keys are not English nouns, so on a
     * real account the counts were simply wrong:
     *
     *     inquiry              lead         פנייה
     *     initial_consultation prospect     ייעוץ ראשוני
     *     family_enrolled      client       לקוח
     *     completed            past_client  הושלם
     *
     * `family_enrolled` does not contain "client", so a business with three
     * enrolled families reported ZERO clients while collecting money from them.
     * `initial_consultation` was not in the lead list either, so half the
     * pipeline was invisible too.
     *
     * `crm_pipeline_stages.stage_type` is the semantic column that exists for
     * exactly this, and `lib/crm/StageTypeUtils` is built on it. Deriving from
     * the rows already fetched above costs no extra query.
     *
     * THE FALLBACK IS LOAD-BEARING. `.in('stage', [])` matches nothing, so an
     * account whose `stage_type` is not populated would go from a wrong number
     * to zero. Where the column is empty the old keys are used, which is no
     * worse than today for those accounts and correct for everyone else.
     * ───────────────────────────────────────────────────────────────────────
     */
    const stageRows = (pipelineStages ?? []) as { stage_key: string; stage_type: string | null }[];
    const keysForTypes = (types: readonly string[]) =>
      stageRows.filter(r => r.stage_type && types.includes(r.stage_type)).map(r => r.stage_key);

    const typedClientKeys = keysForTypes(CLIENT_STAGE_TYPES);
    const typedActiveKeys = keysForTypes(ACTIVE_PIPELINE_TYPES);

    const LEGACY_LEAD_KEYS = ['lead', 'inquiry', 'contacted', 'meeting', 'proposal', 'negotiation', 'discovery', 'qualified'];
    const LEGACY_CLIENT_KEYS = ['client', 'active', 'closed_won'];

    const clientStageKeys = typedClientKeys.length > 0 ? typedClientKeys : LEGACY_CLIENT_KEYS;
    const activeStageKeys = typedActiveKeys.length > 0 ? typedActiveKeys : LEGACY_LEAD_KEYS;

    // 6. Fetch all stats in parallel
    const [
      // CRM stats
      { count: totalContacts },
      { count: newContactsThisWeek },
      { count: becameClientsThisWeek },
      { data: contactsWithActivity },
      { data: contactsByStage },
      // Scheduling stats
      { count: bookings30d },
      { count: upcomingBookings },
      { count: servicesCount },
      { count: activeServicesCount },
      businessProfileResult,
      { count: paidServicesCount },
      { data: serviceShapes },
      stripeConnectResult,
      stripePluginResult,
      // Payments stats
      { data: paymentsData },
      { count: pendingInvoices },
      { data: pendingInvoicesData },
      // Email automation stats (use email_sends table)
      { count: emailsSent30d },
      { count: activeSequences },
      // Automation engine stats (agents)
      { count: workflowsCount },
      { count: executions30d },
      // Website pages
      { data: websitePages },
      // Active smart links
      { data: activeSmartLinkRows },
      // Payment plan templates
      { data: paymentPlans },
      // Website bookings (bookings from website source)
      { count: websiteBookings30d },
      // === DETAILED BREAKDOWN RESULTS ===
      { data: bookingsByStatus },
      { data: contactsBySource },
      { count: activeLeads },
      { count: activeClients },
      { data: allTransactions30d },
      { data: allInvoices30d },
      { data: overdueInvoicesData },
      { count: formSubmissions30d },
      { data: revenueThisWeekData },
      { data: revenueLastWeekData },
      { data: paidInvoicesThisWeekData },
      { data: paidInvoicesLastWeekData },
      { data: paidInvoices30dData },
      { count: bookingsThisWeek },
      { count: bookingsLastWeek },
      { data: serviceRevenueTransactions, error: serviceRevenueTransactionsError },
      { data: serviceRevenueInvoices, error: serviceRevenueInvoicesError },
      { data: servicesForRevenue },
      { data: bookedValueThisWeekData },
      { data: bookedValueLastWeekData },
      { data: bookedValuePeriodData },
      { data: refundLedger30d },
      intakeSettingsResult,
      intakePublishedResult,
      intakeDraftResult,
      channelConnectionsResult,
    ] = await Promise.all([
      // CRM: total contacts
      supabaseServer
        .from('crm_contacts')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id),
      // CRM: new contacts this week
      supabaseServer
        .from('crm_contacts')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .gte('created_at', sevenDaysAgo),
      // CRM: contacts that became clients this week
      /*
       * Became a client in the last seven days.
       *
       * The same pipeline-derived keys as the active-client count above, for the
       * same reason: the English-word match this used ('%client%', 'active',
       * 'closed_won') misses every vertical whose stage key is not an English
       * noun — `family_enrolled`, labelled לקוח, among them.
       *
       * `updated_at` remains a proxy for when the contact moved to the stage,
       * which is the pre-existing approximation here and not something this
       * change alters.
       */
      supabaseServer
        .from('crm_contacts')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .in('stage', clientStageKeys)
        .gte('updated_at', sevenDaysAgo),
      // CRM: contacts with recent activity (to calculate "went quiet")
      supabaseServer
        .from('crm_contacts')
        .select('id, stage, updated_at')
        .eq('user_id', user.id)
        .in('stage', ['lead', 'client']),
      /*
       * CRM: contacts grouped by stage (get all contacts with their stages).
       *
       * Named rather than counted. The funnel map can say a stage leaks but not
       * WHO stopped there, and a rate with no names is not something an owner
       * can act on. Taking the names from the same rows that produce `count`
       * means the two can never disagree — a list drawn from any other source
       * can show five people beside a stage that says four.
       */
      supabaseServer
        .from('crm_contacts')
        .select('id, first_name, last_name, stage, stage_entered_at')
        .eq('user_id', user.id),
      /*
       * Scheduling: APPOINTMENTS in the period, not bookings.
       *
       * This was `scheduling_bookings` filtered by `start_time`, and a package
       * container has no `start_time` — in SQL `>= x` is FALSE for NULL, so
       * every package silently left the count. Measured on one account: 4
       * upcoming reported where 13 were open, the nine missing ones being
       * sessions the owner was expected to attend.
       *
       * Resolved to `{ count }` so the positional destructuring below is
       * untouched: this is a correction to an answer, not a reshaping of the
       * fifty-odd queries that share this array.
       */
      appointmentsInRange(supabaseServer, user.id, periodStart).then(count => ({ count })),
      // Scheduling: appointments still ahead that nobody has settled
      upcomingAppointments(supabaseServer, user.id, now.toISOString()).then(count => ({ count })),
      // Scheduling: all services count
      supabaseServer
        .from('scheduling_services')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id),
      // Scheduling: active services count
      supabaseServer
        .from('scheduling_services')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('status', 'active'),
      // Business profile: availability, userCode, and the answers that decide
      // what the dashboard asks for.
      //
      // The select used to name two columns while five were read off the
      // result. `online_presence_mode`, `payment_mode`, `collection_method`
      // and the calendar fields all came back undefined, so a business that
      // had chosen a booking link looked like one that had answered nothing —
      // and every rule downstream fell back to its "we don't know" branch,
      // which is what told it to publish a website it had declined.
      /*
       * `has_website` and `leads_arrive_by_email`: the two answers the presence
       * mode cannot carry, asked for at last.
       *
       * `business_shape` has REPORTED both for some time, and reported them as
       * null for every account, because this select never asked for them —
       * `(businessProfile as any)?.has_website ?? null` on an object without
       * the key is null, silently and forever. So a business that kept its own
       * site and told the interview its enquiries arrive by email looked
       * exactly like one that answered neither, and the mailbox step was never
       * offered to anybody.
       *
       * Safe to add now: the columns exist (20261105_own_site_and_lead_arrival),
       * which is what the warning beside `business_shape` was waiting for.
       *
       * The comment lives HERE and not in the template literal below, which is
       * the mistake this replaced: that string is sent to PostgREST verbatim,
       * so a comment inside it is part of the column list.
       */
      supabaseServer
        .from('business_profiles')
        .select(`
          scheduling_availability,
          user_code,
          online_presence_mode,
          payment_mode,
          collection_method,
          calendar_sync_enabled,
          calendar_sync_provider,
          theme,
          has_website,
          leads_arrive_by_email
        `)
        .eq('user_id', user.id)
        .maybeSingle(),
      // Check for paid services (price > 0)
      supabaseServer
        .from('scheduling_services')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('status', 'active')
        .gt('price', 0),
      // The shape of what this business sells.
      //
      // Whether it needs working hours, a card processor or company and bank
      // details is not a property of the business — it is read off the
      // services. A practice taking a card for a session and invoicing for a
      // programme needs both; a consultancy that invoices for everything needs
      // no processor at all and must never be asked for one.
      supabaseServer
        .from('scheduling_services')
        // `service_name` and `description` ride along on the query that was
        // already being made: the website's copy for a service is written from
        // its description, so a service without one gets a paragraph the model
        // guessed from its name.
        /*
         * `sale_mode` IS NOT OPTIONAL HERE, and leaving it out was a bug.
         *
         * A quote carries `collection: null` and no price on purpose —
         * `serviceShapeFields` clears both, because what a quote collects is
         * settled in the quote. So a catalogue of quotes read as a catalogue
         * that takes no money, and the dashboard told a contractor who sells
         * nothing but quoted jobs "nothing you sell takes money".
         */
        /*
         * `status` RIDES ALONG, AND THE FILTER IS GONE.
         *
         * This asked for published services only, and three of the counts below
         * are right to want that. The two MONEY counts were not: a service
         * configured to take a card is the answer to "does this business need a
         * processor" whether or not it has been published yet, and
         * `journeyReadiness` will not let it be published until the invoice
         * details — asked for only when a published service takes money — are
         * done. Owners met that as "nothing you sell takes money" beside a
         * connected Stripe account. See `businessShape.countServices`.
         *
         * So the rows come back whole and each count takes the subset it means.
         */
        .select('service_name, description, is_scheduled, collection, price, sale_mode, status')
        .eq('user_id', user.id),
      // Stripe connection check - stripe_connect_accounts table
      supabaseServer
        .from('stripe_connect_accounts')
        .select('stripe_account_id, onboarding_completed')
        .eq('user_id', user.id)
        .maybeSingle(),
      // Stripe connection check - plugin_connections table (OAuth)
      supabaseServer
        .from('plugin_connections')
        .select('profile_data, status, access_token')
        .eq('user_id', user.id)
        .eq('plugin_key', 'stripe')
        .maybeSingle(),
      // Payments: revenue in last 30 days (status='succeeded' per migration)
      //
      // `metadata` says whether a payment is a plan installment. Without it the
      // revenue-sources breakdown could only split money two ways — direct or
      // invoiced — and a plan payment was filed under "direct", which is the
      // one thing it is not.
      /*
       * `refunded` as well as `succeeded`, and `refunded_amount` alongside the
       * amount.
       *
       * These two go together and neither is safe alone. A FULL refund flips
       * `status` to 'refunded', so filtering on 'succeeded' deleted the sale
       * from revenue entirely — the business appeared never to have made it. A
       * PARTIAL refund leaves the status alone, so the whole original amount
       * went on counting as revenue. Widening the filter without subtracting
       * would raise the number; subtracting without widening would leave full
       * refunds invisible.
       *
       * `currency` because a refund must only ever be subtracted from money in
       * its own currency.
       */
      supabaseServer
        .from('payment_transactions')
        .select('amount, refunded_amount, currency, processor_fee, invoice_id, metadata')
        .eq('user_id', user.id)
        .in('status', ['succeeded', 'refunded'])
        .gte('created_at', periodStart),
      // Payments: pending invoices (sent, overdue, or pending - anything not paid/cancelled/draft)
      supabaseServer
        .from('payment_invoices')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .in('status', ['pending', 'sent', 'overdue']),
      // Payments: pending invoices with amounts (for total expected revenue)
      supabaseServer
        .from('payment_invoices')
        .select('amount')
        .eq('user_id', user.id)
        .in('status', ['pending', 'sent', 'overdue']),
      /*
       * Email: how much mail actually LEFT the platform in the last 30 days.
       *
       * ───────────────────────────────────────────────────────────────────────
       * `.in(DISPATCHED_EMAIL_STATUSES)`, not `.eq('status', 'sent')`.
       *
       * The delivery webhook rewrites `status` to `bounced` or `complained`
       * when the provider reports one — days after the send. Asking for 'sent'
       * exactly meant those rows silently LEFT this count, so a figure that can
       * only ever go up would start going down, with nothing on the dashboard
       * accounting for it. A bounced email was still sent; the question here is
       * how much mail went out.
       *
       * `failed` is excluded because it never went out — and note that its
       * `sent_at` IS non-null, written optimistically when the send was
       * attempted, so the `.gte('sent_at', …)` below does not exclude it. This
       * status list is the only thing that does.
       * ───────────────────────────────────────────────────────────────────────
       */
      supabaseServer
        .from('email_sends')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .in('status', [...DISPATCHED_EMAIL_STATUSES])
        .gte('sent_at', periodStart),
      // Email: active sequences
      supabaseServer
        .from('email_sequences')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('is_active', true),
      // Automation engine: active workflows/agents
      supabaseServer
        .from('agents')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('status', 'active'),
      // Automation engine: executions in last 30 days
      supabaseServer
        .from('agent_executions')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .gte('started_at', periodStart),
      // Website: all pages
      supabaseServer
        .from('website_pages')
        .select('id, status, subdomain, page_type, theme')
        .eq('user_id', user.id),
      /*
       * A smart link is the third way a client can reach a booking page, and
       * the only one that needs no site at all.
       *
       * The DESTINATION is selected, not just counted. A link is only a way to
       * reach this business if it leads somewhere a client can actually get to,
       * and a 'landing' or 'website' link points at a page that may still be in
       * draft — in which case the link resolves to nothing. Counting rows alone
       * reported such a business as reachable, so the readiness chain said
       * "Clients can reach you" while every route to them was shut.
       */
      supabaseServer
        .from('smart_links')
        .select('id, destination_type')
        .eq('user_id', user.id)
        .eq('is_active', true),
      // Payment plans defined on services — the offer, not any one client's
      // agreement. Their processors decide whether Stripe is compulsory.
      supabaseServer
        .from('payment_plans')
        .select('allowed_processors, preferred_processor')
        .eq('user_id', user.id)
        .eq('is_active', true),
      // Website: bookings from website source in last 30 days
      supabaseServer
        .from('scheduling_bookings')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('booking_source', 'website')
        .gte('created_at', periodStart),
      // === DETAILED BREAKDOWN QUERIES ===
      /*
       * Scheduling: how the period's appointments turned out.
       *
       * Was `booking.status`, which is the CONTAINER's outcome. A package whose
       * container reads `confirmed` can hold six cancelled sessions, and the
       * report called that business healthy. Counted per session now, and with
       * the two no-show figures `replaces_meeting_id` finally makes separable.
       */
      appointmentOutcomes(supabaseServer, user.id, periodStart).then(data => ({ data })),
      // CRM: contacts by source
      supabaseServer
        .from('crm_contacts')
        .select('source')
        .eq('user_id', user.id),
      // CRM: still in the pipeline — this business's own lead and prospect stages
      supabaseServer
        .from('crm_contacts')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .in('stage', activeStageKeys),
      // CRM: active clients — this business's own client stages
      supabaseServer
        .from('crm_contacts')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .in('stage', clientStageKeys),
      // Payments: all transactions in 30 days (for breakdown by status)
      supabaseServer
        .from('payment_transactions')
        .select('status, amount')
        .eq('user_id', user.id)
        .gte('created_at', periodStart),
      // Payments: invoices in 30 days (for breakdown)
      supabaseServer
        .from('payment_invoices')
        .select('status, amount')
        .eq('user_id', user.id)
        .gte('created_at', periodStart),
      /*
       * Payments: invoices that are LATE.
       *
       * ───────────────────────────────────────────────────────────────────────
       * Every unsettled invoice, filtered below — not `.eq('status','overdue')`.
       *
       * That status is written by a CRON, the overdue sweep, so between an
       * invoice falling due and the next sweep it is late in fact and `sent` in
       * the column. Reading the status alone makes this tile a report about the
       * scheduler rather than about the money, and it disagreed with the orders
       * page, which has always gone by the due date (`isLateEntry`).
       * ───────────────────────────────────────────────────────────────────────
       */
      supabaseServer
        .from('payment_invoices')
        .select('amount, status, due_date')
        .eq('user_id', user.id)
        .in('status', ['pending', 'sent', 'overdue']),
      // Website: form submissions in 30 days
      supabaseServer
        .from('crm_contacts')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('source', 'website_form')
        .gte('created_at', periodStart),
      // Payments: revenue this week (last 7 days). invoice_id comes along so a
      // paid invoice and the transaction that settled it count once, not twice.
      supabaseServer
        .from('payment_transactions')
        .select('amount, refunded_amount, currency, invoice_id')
        .eq('user_id', user.id)
        .in('status', ['succeeded', 'refunded'])
        .gte('created_at', sevenDaysAgo),
      // Payments: revenue last week (7-14 days ago)
      supabaseServer
        .from('payment_transactions')
        .select('amount, refunded_amount, currency, invoice_id')
        .eq('user_id', user.id)
        .in('status', ['succeeded', 'refunded'])
        .gte('created_at', fourteenDaysAgoDate)
        .lt('created_at', sevenDaysAgo),
      // Paid invoices this week (paid_at in last 7 days)
      /*
       * A refunded invoice was still PAID.
       *
       * `status` becomes 'refunded' or 'partially_refunded' by trigger, so
       * `.eq('status', 'paid')` silently dropped those invoices out of revenue
       * — money that genuinely arrived, vanishing because some of it later went
       * back. The refunded part is subtracted below rather than deleted here.
       */
      supabaseServer
        .from('payment_invoices')
        .select('id, amount, refunded_amount, currency')
        .eq('user_id', user.id)
        .in('status', ['paid', 'refunded', 'partially_refunded'])
        .gte('paid_at', sevenDaysAgo),
      // Paid invoices last week (paid_at 7-14 days ago)
      /*
       * A refunded invoice was still PAID.
       *
       * `status` becomes 'refunded' or 'partially_refunded' by trigger, so
       * `.eq('status', 'paid')` silently dropped those invoices out of revenue
       * — money that genuinely arrived, vanishing because some of it later went
       * back. The refunded part is subtracted below rather than deleted here.
       */
      supabaseServer
        .from('payment_invoices')
        .select('id, amount, refunded_amount, currency')
        .eq('user_id', user.id)
        .in('status', ['paid', 'refunded', 'partially_refunded'])
        .gte('paid_at', fourteenDaysAgoDate)
        .lt('paid_at', sevenDaysAgo),
      // Paid invoices 30 days (for total revenue)
      /*
       * A refunded invoice was still PAID.
       *
       * `status` becomes 'refunded' or 'partially_refunded' by trigger, so
       * `.eq('status', 'paid')` silently dropped those invoices out of revenue
       * — money that genuinely arrived, vanishing because some of it later went
       * back. The refunded part is subtracted below rather than deleted here.
       */
      supabaseServer
        .from('payment_invoices')
        .select('id, amount, refunded_amount, currency')
        .eq('user_id', user.id)
        .in('status', ['paid', 'refunded', 'partially_refunded'])
        .gte('paid_at', periodStart),
      /*
       * Appointments this week and last, for the week-on-week line.
       *
       * The same NULL trap as the period counts above: a package never
       * appeared in either week, so a business running mostly on packages saw
       * a trend drawn from the minority of its diary.
       */
      appointmentsInRange(supabaseServer, user.id, sevenDaysAgo).then(count => ({ count })),
      appointmentsInRange(supabaseServer, user.id, fourteenDaysAgoDate, sevenDaysAgo).then(
        count => ({ count })
      ),
      // Revenue by service — money charged for a service, whichever way it came
      // in. Two sources, merged into one row per service below:
      //   * payment_transactions — direct/checkout payments
      //   * payment_invoices     — what was billed for the service
      // An invoice settled through Stripe also produces a transaction carrying
      // invoice_id, so the two are joined on that key rather than summed twice.
      supabaseServer
        .from('payment_transactions')
        /*
         * `refunded_amount` because money that went back is not money a client
         * spent. Without it this band reported a fully refunded payment as a
         * sale: measured on one account, ₪2,400 of returned money counted as
         * purchases, which is why the band read ₪1,025 above what the money
         * page said for the same window. Every other revenue figure on this
         * route nets refunds through `netRevenue`; this one had its own loop
         * and never did.
         */
        .select('service_id, invoice_id, amount, refunded_amount')
        .eq('user_id', user.id)
        .eq('status', 'succeeded')
        .gte('created_at', periodStart),
      supabaseServer
        .from('payment_invoices')
        // `refunded_amount` for the same reason as the transactions above.
        .select('id, service_id, booking_id, amount, status, refunded_amount')
        .eq('user_id', user.id)
        /*
         * `partially_refunded` belongs with `paid` here, and omitting it would
         * have DROPPED revenue this query already counts.
         *
         * Until 20261088 a partly refunded invoice read `paid` — two triggers
         * raced and this one won — so these rows have been inside this filter
         * all along. Settling the race gives them their real status, and
         * without this line the service they were sold against would quietly
         * lose that revenue the day the migration ran.
         *
         * The same fix is already on the two revenue queries above, with the
         * same reasoning spelled out at each.
         */
        .in('status', ['pending', 'sent', 'overdue', 'paid', 'partially_refunded'])
        .gte('created_at', periodStart),
      // Service names for those rows. Names live only on the service row, so a
      // deleted service leaves its revenue attributed but unnamed.
      supabaseServer
        .from('scheduling_services')
        .select('id, service_name')
        .eq('user_id', user.id),
      /*
       * Booked VALUE — what clients ordered, paid or not.
       *
       * Priced from the AGREEMENT now, not from `scheduling_services.price`.
       * That column is NULL for quote-sold services, and `Number(price) || 0`
       * turned NULL into zero in silence: on one account, ninety days, 24 of
       * 41 bookings priced at zero, ten of which had really been invoiced
       * 25,866.64. The figure an owner read as "what I sold" was a quarter of
       * what they had sold, and the missing part was the whole quote channel.
       *
       * Still dated by `created_at` — when the order arrived, not when the
       * appointment is. That is what "booked this week" has always meant, and
       * it is also the only date a package has.
       */
      bookedValueInRange(supabaseServer, user.id, sevenDaysAgo).then(data => ({ data })),
      bookedValueInRange(supabaseServer, user.id, fourteenDaysAgoDate, sevenDaysAgo).then(data => ({
        data,
      })),
      // Booked value across the selected reporting period
      bookedValueInRange(supabaseServer, user.id, periodStart).then(data => ({ data })),
      /*
       * Refunds that HAPPENED in this period, from the ledger.
       *
       * Deliberately not the `refunded_amount` columns, which are attributed to
       * the SALE's date: a refund issued today against a sale from two months
       * ago would silently restate a closed month, and the owner would watch a
       * number they had already reported change underneath them.
       *
       * The ledger carries the refund's own date, which is when a refund
       * belongs — the same basis every accounting system uses. `succeeded` only:
       * a pending or failed refund is not money that has left.
       */
      supabaseServer
        .from('payment_refunds')
        .select('amount, currency, succeeded_at')
        .eq('user_id', user.id)
        .eq('status', 'succeeded')
        .gte('succeeded_at', periodStart),
      // Intake form configuration (repository — no row means never set up)
      intakeRepository.getSettings(user.id),
      // The approved form, if there is one. `is_enabled` says the business
      // wants intake; only this says a client could actually receive it.
      intakeFormRepository.getPublished(user.id),
      intakeFormRepository.getDraft(user.id),
      // Connected social/analytics channels, for the readiness chips
      channelConnectionRepository.findByUser(user.id),
    ]);

    /*
     * The week's funnel as people who came by themselves: contacts not added
     * by the owner or an agent, and clients rather than appointments. Kept out
     * of the positional batch above, where one more slot shifts every name.
     */
    const [selfArrivedThisWeek, clientsBookedThisWeek] = await Promise.all([
      selfArrivedContactsSince(supabaseServer, user.id, sevenDaysAgo),
      clientsWhoBookedSince(supabaseServer, user.id, sevenDaysAgo),
    ]);

    // Settled long ago — started before the batch above, read now.
    const activeCapabilityKeys = new Set<string>(await capabilityKeysPromise);

    requestLogger.info(
      { userId: user.id, capabilities: Array.from(activeCapabilityKeys) },
      'Active capabilities for user'
    );

    // Business profile and invoice details — the two readiness steps that live
    // in user settings rather than in the configuration dialog.
    //
    // Started here and awaited at the end, so it runs alongside the analytics
    // and milestone fetches below rather than adding a fourth sequential round
    // trip to an endpoint that already makes three.
    //
    // Kept out of the batch above and wrapped in its own catch because it reads
    // `logo_url`, which only exists once the business-logo migration has run.
    // A failure here means one absent block and two hidden chips, never a
    // degraded stats response.
    const profileReadinessPromise: Promise<
      | {
          profile_complete: boolean;
          invoicing_complete: boolean;
          profile_missing: ProfileField[];
          invoicing_missing: InvoiceField[];
        }
      | undefined
    > = (async () => {
      try {
        const [{ data: profileRow, error: profileError }, { data: orgRow }] = await Promise.all([
          supabaseServer
            .from('business_profiles')
            .select(
              /*
               * `invoice_document_type` and `invoice_prices_include_tax` are
               * not decoration here: `missingInvoiceFields` resolves which
               * document this business issues before deciding whether a tax ID
               * is owed. Without them every row reads as a receipt, and a
               * business that genuinely issues tax invoices would be told on
               * the dashboard that its invoicing was complete while the
               * publish gate, which selects everything, refused it.
               */
              /*
               * `phone` and `email` for the same reason: they are profile
               * gates now, and a column left out of a select arrives as
               * undefined, which `hasValue` reads as empty. Omitting them
               * would have told every account on the platform that its
               * contact details were missing while the settings form showed
               * them filled in.
               */
              'company_name, vertical, phone, email, logo_url, invoice_company_name, invoice_tax_id, invoice_address, invoice_bank_name, invoice_bank_account, invoice_payment_instructions, invoice_document_type, invoice_prices_include_tax'
            )
            .eq('user_id', user.id)
            .maybeSingle(),
          // The rest of the same settings form. Keyed by owner, not user_id.
          supabaseServer
            .from('organizations')
            .select('settings')
            .eq('owner_user_id', user.id)
            .maybeSingle(),
        ]);

        if (profileError) throw profileError;

        const orgSettings = (orgRow?.settings ?? {}) as Record<string, string | null>;

        return {
          profile_complete: isBusinessProfileComplete(profileRow, orgSettings),
          invoicing_complete: isInvoicingComplete(profileRow),
          profile_missing: missingProfileFields(profileRow, orgSettings),
          invoicing_missing: missingInvoiceFields(profileRow),
        };
      } catch (err) {
        // Left undefined so the dashboard omits both chips. Claiming a step is
        // unfinished because we could not read it would nag about work that
        // may well be done.
        requestLogger.warn({ err }, 'Could not read profile readiness — chips omitted');
        return undefined;
      }
    })();

    // Fetch website analytics
    let websiteVisitors30d = 0;
    let websiteVisitors7d = 0;
    let websiteVisitorsToday = 0;
    try {
      const analyticsRepo = new WebsiteAnalyticsRepository(supabaseServer);
      // Don't filter by subdomain - user_id is sufficient
      const analyticsResult = await analyticsRepo.getSummary(user.id);
      if (analyticsResult.data) {
        websiteVisitors30d = analyticsResult.data.visitors_30d;
        websiteVisitors7d = analyticsResult.data.visitors_7d;
        websiteVisitorsToday = analyticsResult.data.visitors_today;
      }
    } catch (err) {
      requestLogger.warn({ err }, 'Failed to fetch website analytics');
    }

    // Fetch milestone data (first visitor, first contact, first booking)
    const [
      { data: firstVisitorData },
      { data: firstContactData },
      { data: firstBookingData },
    ] = await Promise.all([
      // First website visitor (from website_page_views table)
      supabaseServer
        .from('website_page_views')
        .select('created_at, referer')
        .eq('user_id', user.id)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle(),
      // First CRM contact
      supabaseServer
        .from('crm_contacts')
        .select('created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle(),
      // First booking (any booking)
      // Note: total_amount was removed from scheduling_bookings (now in payment_transactions)
      supabaseServer
        .from('scheduling_bookings')
        .select('created_at, status')
        .eq('user_id', user.id)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle(),
    ]);

    // Return raw dates - formatting will be done on client side with proper locale
    const firstVisitorDate = firstVisitorData?.created_at || undefined;
    const firstVisitorSource = firstVisitorData?.referer || 'direct';
    const firstContactDate = firstContactData?.created_at || undefined;
    const firstBookingDate = firstBookingData?.created_at || undefined;
    // Note: firstBookingAmount no longer available - total_amount was removed from scheduling_bookings

    // Debug log for milestone data
    requestLogger.info({
      firstVisitorData,
      firstContactData,
      firstBookingData,
    }, 'Milestone data fetched');

    // Revenue is collected money, and it is collected in exactly two shapes: a
    // payment_transaction, or an invoice marked paid outside one. An invoice
    // settled through Stripe is both — the transaction carries its invoice_id —
    // so the invoice side drops whatever a transaction already accounts for.
    type MoneyRow = {
      amount: number | string | null;
      refunded_amount?: number | string | null;
      currency?: string | null;
      processor_fee?: number | string | null;
    };
    type TransactionRow = MoneyRow & { invoice_id: string | null };
    type PaidInvoiceRow = MoneyRow & { id: string };

    /*
     * NET, not gross. The rules are in `lib/payments/revenueMath`, tested
     * there — this route is 1,500 lines and the arithmetic behind a number the
     * owner reports to other people should not be buried in the middle of it.
     */
    const sumNet = (rows: unknown): number => netRevenue((rows as MoneyRow[] | null) || []);
    const sumGross = (rows: unknown): number => grossRevenue((rows as MoneyRow[] | null) || []);

    const sumAmounts = sumNet;

    const settledInvoiceIdsIn = (transactions: unknown): Set<string> =>
      new Set(
        ((transactions as TransactionRow[] | null) || [])
          .map(t => t.invoice_id)
          .filter((id): id is string => !!id)
      );

    const invoicesNotSettledByTransaction = (invoices: unknown, transactions: unknown): PaidInvoiceRow[] => {
      const settled = settledInvoiceIdsIn(transactions);
      return ((invoices as PaidInvoiceRow[] | null) || []).filter(inv => !settled.has(inv.id));
    };

    // Net here as well: an invoice paid by bank transfer and later refunded is
    // money that came in and went back out, and only the difference is revenue.
    const sumInvoicesNotSettledByTransaction = (invoices: unknown, transactions: unknown): number =>
      sumNet(invoicesNotSettledByTransaction(invoices, transactions));

    const paymentTransactionsRevenue30d = sumAmounts(paymentsData);
    const paymentRevenueThisWeek = sumAmounts(revenueThisWeekData);
    const paymentRevenueLastWeek = sumAmounts(revenueLastWeekData);

    const invoiceRevenueThisWeek = sumInvoicesNotSettledByTransaction(paidInvoicesThisWeekData, revenueThisWeekData);

    /*
     * How many payments arrived this week, de-duplicated exactly as the money
     * is: an invoice settled by a transaction is one payment, not two. Counted
     * off the same two arrays and the same filter as `revenueThisWeek`, so the
     * count and the sum can never describe different sets — a business seeing
     * "2 paid" beside a total is entitled to assume the total is those two.
     */
    const paymentsReceivedThisWeek =
      ((revenueThisWeekData as unknown[] | null) || []).length +
      invoicesNotSettledByTransaction(paidInvoicesThisWeekData, revenueThisWeekData).length;
    const invoiceRevenueLastWeek = sumInvoicesNotSettledByTransaction(paidInvoicesLastWeekData, revenueLastWeekData);
    const invoiceRevenue30d = sumInvoicesNotSettledByTransaction(paidInvoices30dData, paymentsData);

    /*
     * Gross, refunds and net — shown together, because a net figure alone
     * cannot be checked.
     *
     * An owner looking at a number that dropped needs to see whether they sold
     * less or refunded more, and those are entirely different problems.
     */
    const invoicesOutsideTransactions30d = invoicesNotSettledByTransaction(
      paidInvoices30dData,
      paymentsData
    );

    const grossRevenue30d =
      sumGross(paymentsData) + sumGross(invoicesOutsideTransactions30d);

    // From the ledger, by the refund's own date — see the query.
    const refundsAmount30d =
      ((refundLedger30d as Array<{ amount: number | string | null }> | null) || []).reduce(
        (sum, row) => sum + (Number(row.amount) || 0),
        0
      );

    /*
     * Net is gross minus refunds ISSUED in the period, not minus the refunded
     * amounts carried on this period's sales. The two differ whenever a refund
     * crosses a month boundary, and this is the one that does not restate a
     * month that has already been reported.
     */
    const netRevenue30d = Math.round((grossRevenue30d - refundsAmount30d) * 100) / 100;

    /*
     * What the processor kept.
     *
     * Transactions only — an invoice settled outside Stripe (bank transfer, cash)
     * has no processing fee, and counting it as unknown would make the coverage
     * figure below look worse than it is.
     */
    const fees30d = processorFees(((paymentsData as MoneyRow[] | null) || []));

    /*
     * What the refunds cost in fees.
     *
     * Stripe keeps its processing fee on a refunded payment — that is what
     * makes a refund cost the business money instead of being neutral. So the
     * true cost of refunding is the refunded amount PLUS the fee that was
     * already paid to collect it and is not coming back.
     *
     * Distinct from `processor_fees_30d`, which is every fee on every payment.
     * These two coincide only on an account where everything was refunded.
     *
     * Read off the transaction, not off `payment_refunds.refund_fee`: that
     * column exists and is documented in the catalog, but nothing has ever
     * written to it, so it is null on every row.
     */
    const refundFeesKept30d =
      (((paymentsData as MoneyRow[] | null) || []))
        .filter(row => (Number(row.refunded_amount) || 0) > 0)
        .reduce((sum, row) => sum + (Number(row.processor_fee) || 0), 0);

    const revenueCurrencies = revenueByCurrency([
      ...(((paymentsData as MoneyRow[] | null) || [])),
      ...invoicesOutsideTransactions30d,
    ]);

    // Refunds counted the same way the money is: how much went back in each
    // currency, never added across them.
    const refundsByCurrency = (() => {
      const totals: Record<string, number> = {};
      for (const row of ((refundLedger30d as Array<{ amount: number | string | null; currency: string | null }> | null) || [])) {
        const currency = (row.currency || 'unknown').toUpperCase();
        totals[currency] = (totals[currency] ?? 0) + (Number(row.amount) || 0);
      }
      return totals;
    })();

    // Total weekly revenue = payment_transactions plus invoices paid outside them.
    // Bookings carry no amount of their own since total_amount was dropped, so
    // there is no third term here any more.
    const revenueThisWeek = paymentRevenueThisWeek + invoiceRevenueThisWeek;
    const revenueLastWeek = paymentRevenueLastWeek + invoiceRevenueLastWeek;

    // Booked value — the worth of what clients ordered, priced from the service,
    // whether or not it has been paid for. This is what the dashboard's
    // "booked this week" card means; revenue_* above is money actually collected.
    // PostgREST returns a to-one embed as an object, but returns an array when it
    // can't prove the relationship is to-one. Handle both so a shape change can't
    // silently turn this into zero. price is DECIMAL, so it may arrive as a string.
    /*
     * `total` is the PRIMARY currency's figure, not a sum across currencies —
     * CLAUDE.md § Currency, which the old `sumBookedValue` broke by adding raw
     * numbers whatever they were denominated in. `byCurrency` keeps them apart
     * for any caller that can show more than one.
     */
    const bookedValueThisWeek = bookedValueThisWeekData.total;
    const bookedValueLastWeek = bookedValueLastWeekData.total;
    const bookedValuePeriod = bookedValuePeriodData.total;


    // === PROCESS DETAILED BREAKDOWN DATA ===

    // Scheduling breakdown by status
    /*
     * The period's outcomes, now counted per APPOINTMENT rather than per
     * booking — see the query note above.
     *
     * The four names on the wire are kept. They are read by the dashboard, the
     * header, the live dashboard and the briefing's narration, and renaming
     * them to match the meetings table would be a second change riding along
     * inside a correction. What each one MEANS is unchanged: a confirmed
     * appointment is one nobody has settled, and a completed one is one that
     * was held.
     */
    const bookingStatusCounts = {
      confirmed: bookingsByStatus?.open ?? 0,
      completed: bookingsByStatus?.held ?? 0,
      cancelled: bookingsByStatus?.cancelled ?? 0,
      no_show: bookingsByStatus?.no_show ?? 0,
    };

    // Contacts by source breakdown
    const sourceCountMap: Record<string, number> = {};
    (contactsBySource || []).forEach((c: { source: string | null }) => {
      const source = c.source || 'unknown';
      sourceCountMap[source] = (sourceCountMap[source] || 0) + 1;
    });
    const contactsBySourceArray = Object.entries(sourceCountMap)
      .map(([source, count]) => ({ source, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5); // Top 5 sources

    /*
     * Payment transactions breakdown.
     *
     * A REFUNDED CHARGE SUCCEEDED. The card was charged; the money was returned
     * later, which is a separate event with its own row in `payment_refunds`.
     * The success rate on the reports page divides succeeded by
     * succeeded + failed, so every refunded sale used to vanish from BOTH sides
     * — an account with two refunded sales and two clean ones reported "2 of 2"
     * when four charges went through, and any account with failures alongside
     * refunds got a rate that was simply wrong.
     *
     * `charged` is what that rate should be built on: every charge the
     * processor accepted, whatever happened to the money afterwards.
     */
    const transactionCounts = { succeeded: 0, failed: 0, refunded: 0 };
    (allTransactions30d || []).forEach((t: { status: string }) => {
      if (t.status in transactionCounts) {
        transactionCounts[t.status as keyof typeof transactionCounts]++;
      }
    });
    const chargedTransactions30d = transactionCounts.succeeded + transactionCounts.refunded;

    // Invoice breakdown
    const invoiceCounts = { sent: 0, paid: 0 };
    let totalInvoiceAmount = 0;
    let paidInvoiceCount = 0;
    (allInvoices30d || []).forEach((inv: { status: string; amount: number }) => {
      /*
       * Everything that reached a client counts as sent — and OVERDUE is the
       * one that mattered.
       *
       * `markOverdueInvoices` rewrites a late invoice from 'sent' to 'overdue',
       * and this counted neither 'overdue' nor 'refunded'. So an invoice going
       * unpaid quietly left the denominator, and the collection rate climbed
       * back toward 100% as invoices aged — the rate reporting best at exactly
       * the moment collection was going worst, which is the failure this KPI
       * exists to catch.
       *
       * A refunded invoice was sent AND paid; the refund is a later event and
       * belongs to the refund rate, not to whether the client ever paid.
       * Draft and cancelled stay out: neither was ever owed.
       */
      if (
        inv.status === 'sent' ||
        inv.status === 'paid' ||
        inv.status === 'overdue' ||
        inv.status === 'refunded'
      ) {
        invoiceCounts.sent++;
      }
      if (inv.status === 'paid' || inv.status === 'refunded') invoiceCounts.paid++;
      // The average-invoice figures below stay on genuinely paid invoices: a
      // refunded one is money that came and went, and averaging it in would
      // overstate what a typical invoice is worth.
      if (inv.status === 'paid') {
        paidInvoiceCount++;
        totalInvoiceAmount += inv.amount || 0;
      }
    });
    const averageInvoiceAmount = paidInvoiceCount > 0 ? totalInvoiceAmount / paidInvoiceCount : 0;

    /*
     * WHAT IS ACTUALLY LATE.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * The same rule the orders page applies, and for the same reason the
     * installment block below already gives: the two screens must not disagree
     * about one debt. They did. A live account showed
     *
     *     reports   תשלומים באיחור   ₪1,600   (5 invoices)
     *     orders    באיחור           ₪2,800
     *
     * and the whole ₪1,200 gap was plan periods past their due date with no
     * invoice raised — money the client owes and nobody is chasing, reported
     * here as not existing.
     *
     * `isLateEntry` is not reused directly: it takes an already-mapped
     * `MoneyStatus`, and mapping a raw invoice row needs its transactions too.
     * The RULE is reproduced, which is what has to match.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const todayKey = new Date().toISOString().slice(0, 10);

    const lateInvoices = (overdueInvoicesData || []).filter(
      (inv: { status?: string | null; due_date?: string | null }) =>
        inv.status === 'overdue' ||
        (Boolean(inv.due_date) && String(inv.due_date).slice(0, 10) < todayKey)
    );

    const overdueInvoices = lateInvoices.length;
    const overdueInvoicesAmount = lateInvoices.reduce(
      (sum: number, inv: { amount: number }) => sum + (inv.amount || 0),
      0
    );

    // Calculate pending invoices total amount (what clients owe)
    const pendingInvoicesAmount = (pendingInvoicesData || []).reduce((sum: number, inv: { amount: number }) => sum + (inv.amount || 0), 0);

    /**
     * Money owed on payment plans, which is owed money too.
     *
     * An installment is not an invoice — it becomes one only when it is charged
     * — so every figure here was blind to plan money: a business eleven months
     * into a twelve-month plan was reported as owed nothing, on the reports page
     * and on the dashboard both. The payments list already counted it, so the
     * two screens disagreed about the same debt.
     *
     * `paid` is settled and `cancelled` was called off; `pending` and `overdue`
     * are still coming. Not windowed, matching the pending-invoice figures above,
     * which are also all-time despite the `_30d` in the names they feed.
     *
     * Its own query rather than a 49th entry in the fan-out above: that array is
     * already the heaviest thing on this route, and this is one indexed read.
     */
    const { data: unpaidInstallments, error: installmentError } = await supabaseServer
      .from('payment_plan_installments')
      // `due_date` so the late half below can tell an overdue stage from one
      // that is simply still ahead. Both figures read these same rows.
      .select('amount, due_date')
      .eq('user_id', user.id)
      .in('status', ['pending', 'overdue'])
      /*
       * Only stages nothing else is counting.
       *
       * Billing a stage RAISES an invoice for the same money and writes its id
       * back onto the stage. From that moment the debt is in `pendingInvoicesAmount`
       * above, and adding the stage to it counted the same money twice — the
       * figure below is their SUM, so every billed-but-unpaid stage inflated
       * `totalOwedAmount` by its own amount.
       *
       * The same rule the money list uses (`billedAsAnEntry` in `moneyItems`), so
       * the reports page and the orders page cannot disagree about one debt.
       *
       * A stage with no invoice is still counted: an accepted milestone waiting
       * on the owner is agreed money with nothing else representing it.
       */
      .is('invoice_id', null);

    if (installmentError) {
      // Said out loud. Swallowed, this reports a business with live plans as
      // owed nothing — which is the bug this block exists to fix.
      requestLogger.warn({ err: installmentError }, 'Could not read plan installments for owed totals');
    }

    const planOwedAmount = (unpaidInstallments || []).reduce(
      (sum: number, row: { amount: number }) => sum + (Number(row.amount) || 0),
      0
    );
    const planPendingCount = unpaidInstallments?.length || 0;

    /*
     * The half of that debt which is already LATE.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * `isLatePeriod` from `moneyItems` — the orders page's own predicate, not a
     * second opinion about the same rows. A period carries no overdue status
     * (no cron stamps them), so its due date is the only thing that can say.
     *
     * Scoped exactly like `planOwedAmount` above: `invoice_id IS NULL`, so a
     * billed stage is left to its invoice and counted once. Without that these
     * would double every stage that had been invoiced and not paid.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const latePlanPeriods = (unpaidInstallments || []).filter(
      (row: { due_date?: string | null }) => isLatePeriod({ dueDate: row.due_date ?? null })
    );

    const planLateAmount = latePlanPeriods.reduce(
      (sum: number, row: { amount: number }) => sum + (Number(row.amount) || 0),
      0
    );
    const planLateCount = latePlanPeriods.length;

    /**
     * Potential money lost: billed or agreed, then called off.
     *
     * Feeds the reports page's Money Lost card, and only that.
     *
     * NOT the orders page: that list is money in and out — what arrived and what
     * is still coming — and a write-off is neither. NOT the insight dashboard
     * either, where three detectors already report cancellations from the BOOKING
     * price on a window; a second all-time figure derived from the INVOICE would
     * disagree with them the moment a discount or an uninvoiced booking pulled
     * the two apart. See `cancelledMoneyOf` for the full note.
     *
     * ── The rule lives in `moneyItems`, not here ──────────────────────────────
     * `cancelledMoneyOf` / `cancelledPlanMoneyOf` are shared with the orders
     * money engine on purpose. Both take loose rows so this route can hand them
     * raw DB records. Do not inline the arithmetic: it nets refunds, and a second
     * copy that forgot to would disagree with the refund card by exactly the
     * refunded amount while looking perfectly reasonable.
     *
     * ── All-time, like the owed figures above ─────────────────────────────────
     * Not windowed, for the same reason `planOwedAmount` is not: a loss does not
     * stop being a loss on day 31, and the pending-invoice figures beside it are
     * all-time too despite the `_30d` in the names they feed. The reader is told
     * which it is in the card's own subtitle.
     */
    const [cancelledInvoicesResult, cancelledStagesResult, openProposalsResult] = await Promise.all([
      supabaseServer
        .from('payment_invoices')
        .select('status, amount, refunded_amount, currency')
        .eq('user_id', user.id)
        .eq('status', 'cancelled')
        /*
         * SENT, OR RAISED AGAINST A BOOKING.
         *
         * ───────────────────────────────────────────────────────────────────
         * This was `sent only`, on the reasoning that a binned draft lost
         * nobody anything: the client was never told a number, so no number was
         * ever coming. That holds for an owner's abandoned scratch invoice and
         * it is why drafts are excluded from owed money too.
         *
         * It does NOT hold for an invoice raised against a booking. Found on a
         * live account, 2026-10-09: two cancelled invoices with no `sent_at`,
         * INV-00033 for 5,000 and INV-00034 for 4,000, both carrying a
         * `booking_id` whose booking status was COMPLETED, both with a real
         * contact. That is finished work, invoiced and then written off — 9,000
         * of it — and the figure reported 10,700 while the orders page, which
         * applies no `sent_at` filter at all, reported 19,700. An owner saw the
         * two pages disagree and was right to.
         *
         * A `booking_id` is the signal that something real sits behind the
         * invoice. Keeping `sent_at` as the other arm preserves the original
         * protection for an invoice typed, binned, and attached to nothing.
         *
         * Residual difference from the orders page: a cancelled scratch draft
         * with no booking still counts there and not here. That is a genuine
         * disagreement about what "lost" means and wants ONE shared definition
         * rather than a second filter bolted on here.
         * ───────────────────────────────────────────────────────────────────
         */
        .or('sent_at.not.is.null,booking_id.not.is.null'),
      supabaseServer
        .from('payment_plan_installments')
        .select('status, amount')
        .eq('user_id', user.id)
        .eq('status', 'cancelled')
        /*
         * A cancelled stage that HAS an invoice is already counted above as that
         * cancelled invoice. Counting both writes the same phase off twice — the
         * identical trap `.is('invoice_id', null)` avoids for owed money.
         */
        .is('invoice_id', null),
      /*
       * Money QUOTED and still waiting for an answer.
       *
       * ───────────────────────────────────────────────────────────────────────
       * The fourth state money can be in, and the only one this endpoint did
       * not report: arrived, agreed-but-unpaid and written-off were all here,
       * while a business with a quote out for 20,000 read the same as one with
       * none. It is the top of the money funnel and belongs in an overview.
       *
       * 'sent' and 'viewed' ONLY — never 'draft'. The same reasoning as the
       * cancelled-invoice filter above: a draft was never shown to anybody, so
       * no number is waiting on anybody, and counting it would report the
       * owner's own unfinished writing as pipeline. 'accepted' and 'declined'
       * are decided and belong to invoices or to nothing.
       * ───────────────────────────────────────────────────────────────────────
       */
      supabaseServer
        .from('proposals')
        .select('total')
        .eq('user_id', user.id)
        .in('status', ['sent', 'viewed']),
    ]);

    if (cancelledInvoicesResult.error || cancelledStagesResult.error) {
      // Said out loud rather than swallowed: silently reporting zero lost reads
      // as a clean record the business has not necessarily earned.
      requestLogger.warn(
        { err: cancelledInvoicesResult.error || cancelledStagesResult.error },
        'Could not read cancelled money for the lost-potential figure'
      );
    }

    const lostFromInvoices = (cancelledInvoicesResult.data || []).reduce(
      (sum: number, row: { status: string; amount: number; refunded_amount?: number | null }) =>
        sum +
        cancelledMoneyOf({
          status: row.status,
          amount: row.amount,
          refunded: row.refunded_amount,
          // Already filtered to sent in the query; naming it keeps the shared
          // rule's second guard meaningful rather than accidentally satisfied.
          sentAt: 'sent',
        }),
      0
    );

    const lostFromStages = (cancelledStagesResult.data || []).reduce(
      (sum: number, row: { status: string; amount: number }) =>
        sum + cancelledPlanMoneyOf({ status: row.status, amount: row.amount, invoiceId: null }),
      0
    );

    const lostPotentialAmount = lostFromInvoices + lostFromStages;
    const lostPotentialCount =
      (cancelledInvoicesResult.data?.length || 0) + (cancelledStagesResult.data?.length || 0);

    /** Everything a client still owes, however it was arranged. */
    const totalOwedAmount = pendingInvoicesAmount + planOwedAmount;

    /*
     * Quoted and undecided. Summed across currencies like every other flat
     * total on this endpoint; `revenue_by_currency` and the page's mixed-
     * currency notice are how that is made honest.
     */
    const openProposalsAmount = (openProposalsResult.data || []).reduce(
      (sum: number, p: { total: number | string | null }) => sum + (Number(p.total) || 0),
      0
    );
    const openProposalsCount = openProposalsResult.data?.length || 0;

    /**
     * Where the money came from, counted once each.
     *
     * The breakdown under the cards had two rows and summed to less than the
     * headline above it. Two reasons, both visible on one small account:
     *
     *   - Every succeeded payment was filed under "direct", including the ones
     *     settling an invoice and the ones paying a plan installment. The
     *     invoices row then had to SUBTRACT anything a payment had settled to
     *     avoid double counting — so an invoice paid by card showed as a row
     *     reading "1 invoice, 0.00", and its money appeared under direct.
     *   - Plans were not a row at all, so a plan's money — collected and owed
     *     alike — was missing from a total the reader compares against the
     *     headline figure.
     *
     * Each payment is now attributed to exactly one origin, which is what makes
     * the three rows add up to the revenue card above them.
     */
    const succeededPayments = (paymentsData || []) as Array<{
      amount: number;
      invoice_id: string | null;
      metadata: Record<string, unknown> | null;
    }>;

    const isPlanPayment = (row: { metadata: Record<string, unknown> | null }) =>
      row.metadata?.source === 'payment_plan';

    const planCollected = succeededPayments
      .filter(isPlanPayment)
      .reduce((sum, row) => sum + (Number(row.amount) || 0), 0);

    const invoiceCollected = succeededPayments
      .filter(row => !isPlanPayment(row) && row.invoice_id)
      .reduce((sum, row) => sum + (Number(row.amount) || 0), 0);

    const directPayments = succeededPayments.filter(row => !isPlanPayment(row) && !row.invoice_id);
    const directCollected = directPayments.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);

    // Calculate "went quiet" - contacts in lead/client stage with no activity in last 14 days
    const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
    const wentQuietCount = (contactsWithActivity || []).filter((contact: { id: string; stage: string; updated_at: string }) => {
      const updatedAt = new Date(contact.updated_at);
      return updatedAt < fourteenDaysAgo;
    }).length;

    /*
     * People who started a booking and never came back.
     *
     * Its own await rather than a slot in the `Promise.all` above: that array
     * is destructured positionally, and a value whose resolved shape does not
     * match its slot is `undefined` at request time with a clean typecheck and
     * a clean build behind it. That mistake was made once in this file already.
     *
     * Three reads, and the figure is usually zero, so the cost is a rounding
     * error against the fifty queries that precede it.
     */
    const abandonedContacts = await abandonedContactCount(supabaseServer, user.id);

    /*
     * Two independent reads for the journey card, together:
     *
     *   · open meetings in the next 7 days, for the clients stage. Same rule as
     *     `upcoming_count` (open only), bounded to a week.
     *   · the owner's clock, for the day counts below. Read through the
     *     repository; NULL (never asked) reads UTC inside `daysInStage`, and a
     *     failed read degrades the same way rather than failing the dashboard.
     *
     * Their own `Promise.all` for the same reason as the line above: the big
     * positional one is not reshaped.
     */
    const [appointmentsNext7d, timezoneRead] = await Promise.all([
      upcomingAppointments(
        supabaseServer,
        user.id,
        now.toISOString(),
        new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString()
      ),
      userPreferencesRepository.findTimezone(user.id),
    ]);
    const ownerTimezone = timezoneRead.data ?? null;

    // Count contacts per pipeline stage
    const stageCountMap: Record<string, number> = {};
    /*
     * The same rows, kept rather than only tallied, so a stage can describe how
     * long its people have been waiting. One pass: `count` and `waiting` are
     * the same rows read two ways, which is what stops them disagreeing.
     */
    const waitingByStage: Record<string, Array<{ id: string; name: string; days: number }>> = {};
    const enteredAtById = new Map<string, number>();
    (contactsByStage || []).forEach((contact: {
      id?: string | null;
      first_name?: string | null;
      last_name?: string | null;
      stage: string;
      stage_entered_at?: string | null;
    }) => {
      stageCountMap[contact.stage] = (stageCountMap[contact.stage] || 0) + 1;

      /*
       * Everyone counts toward the buckets, named or not — the buckets are a
       * census of the stage and must match `count`. Only the OLDEST has to be
       * nameable, and that is handled when one is chosen.
       */
      const since = contact.stage_entered_at ? Date.parse(contact.stage_entered_at) : NaN;
      /* Calendar days on the owner's clock, not elapsed 24-hour blocks in UTC:
         the floor read one day short of the owner's calendar (see `daysInStage`). */
      const days = Number.isFinite(since) ? daysInStage(since, now.getTime(), ownerTimezone) : 0;
      if (contact.id && Number.isFinite(since)) enteredAtById.set(contact.id, since);

      const name = `${contact.first_name ?? ''} ${contact.last_name ?? ''}`.trim();
      (waitingByStage[contact.stage] ??= []).push({ id: contact.id ?? '', name, days });
    });

    /*
     * Each stage reduced to its shape. Constant size per stage however many
     * people it holds, which is the whole point of sending this rather than a
     * list — a six-hundred-contact stage costs the same as a six.
     */
    const waitingSummary: Record<string, NonNullable<PipelineStageCount['waiting']>> = {};
    for (const [stageKey, rows] of Object.entries(waitingByStage)) {
      /* Longest first, so the oldest is simply the head of the list. */
      rows.sort((a, b) => b.days - a.days);
      /* The oldest NAMED one. An unnamed row still counts in the buckets, but
         cannot be offered as the contact to open first. */
      const oldest = rows.find(row => row.name && row.id);

      waitingSummary[stageKey] = {
        total: rows.length,
        over30: rows.filter(row => row.days >= LONG_STUCK_DAYS).length,
        over14: rows.filter(row => row.days >= STUCK_DAYS && row.days < LONG_STUCK_DAYS).length,
        recent: rows.filter(row => row.days < STUCK_DAYS).length,
        ...(oldest ? { oldest: { id: oldest.id, name: oldest.name, days: oldest.days } } : {}),
      };
    }

    /*
     * What actually moved between stages, for the funnel map's connectors.
     *
     * Read from recorded stage changes rather than from the occupancy above —
     * see `PipelineStageCount.arrived`. Best-effort: a business with no stage
     * history simply gets no flow figures, and the map falls back to saying it
     * cannot judge rather than inventing a rate.
     */
    /*
     * ── FROM `business_events`, WHICH IS WHERE THE HISTORY ACTUALLY IS ────────
     *
     * This read `crm_activities` rows of type `stage_changed`. Exactly one code
     * path writes those — the manual contact edit — so a stage moved by a
     * payment, a proposal or an automation left no trace, and the table held
     * fourteen rows across the entire platform, none of them newer than five
     * weeks. Every account therefore had no cohort, fell through to comparing
     * the two stations' headcounts, and reported people who had merely arrived
     * as people who had dropped out.
     *
     * `trg_contact_events` writes these from a database trigger, so they cannot
     * be missed by a code path that forgot to log. Creations are read as well
     * as moves: a contact filed under the first stage ARRIVED there, and
     * without that the top of the funnel has departures and no arrivals, which
     * is the one stage every business most wants measured.
     */
    /*
     * Raised from 2000 with the creations. Movements alone were rare enough
     * that the cap was unreachable; one row per contact created in 60 days
     * is not, and a truncated cohort is WORSE than none — ascending order
     * keeps the oldest rows, so the arrivals survive and the later moves out
     * are the ones dropped, which reports a healthy funnel as a blocked one.
     * Warned about below rather than silently believed.
     *
     * Read in pages of `STAGE_EVENT_PAGE`: no single read may fetch more than
     * 1,000 rows (FF1-R1, `rangeCap.source.guard`), so the ceiling is reached
     * by paging rather than by one large `.limit`.
     */
    const stageSince = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000).toISOString();
    const stageEventRows: Record<string, unknown>[] = [];
    let stageEventError: unknown = null;
    for (let offset = 0; offset < STAGE_EVENT_CAP; offset += STAGE_EVENT_PAGE) {
      const size = Math.min(STAGE_EVENT_PAGE, STAGE_EVENT_CAP - offset);
      const { data: page, error: pageError } = await supabaseServer
        .from('business_events')
        /* `contact_id` and not `entity_id`: the null on a deleted contact is how
           that contact leaves the cohort. See `parseStageMoveFromEvent`. */
        .select('event_type, contact_id, metadata, created_at')
        .eq('user_id', user.id)
        .in('event_type', ['contact.created', 'contact.stage_changed'])
        .gte('created_at', stageSince)
        .order('created_at', { ascending: true })
        .range(offset, offset + size - 1);

      if (pageError) {
        stageEventError = pageError;
        break;
      }
      stageEventRows.push(...((page ?? []) as Record<string, unknown>[]));
      if (!page || page.length < size) break;
    }

    if (stageEventError) {
      requestLogger.warn(
        { err: stageEventError },
        'Could not read stage history; funnel connectors will show as unjudged'
      );
    }

    if (stageEventRows.length >= STAGE_EVENT_CAP) {
      requestLogger.warn(
        { cap: STAGE_EVENT_CAP },
        'Stage history hit the row cap; funnel cohorts may be understated'
      );
    }

    const stageMoves = stageEventRows
      .map(row => parseStageMoveFromEvent(row))
      .filter((move): move is NonNullable<typeof move> => move !== null);

    /*
     * The pipeline's own order, so progress can mean FORWARD.
     *
     * Available here all along and never passed, which left `computeStageFlow`
     * on its documented fallback: any movement counts. A lead marked Inactive
     * then read as a lead who had moved on, so losing people showed up as
     * throughput and the connector above them went green for it.
     */
    const stageRanks: StageRank[] = (pipelineStages || []).map((stage: any) => ({
      stageKey: String(stage.stage_key),
      position: Number(stage.position ?? 0),
      type: (stage.stage_type ?? null) as string | null,
    }));

    const flowByStage = new Map(
      computeStageFlow(stageMoves, { now: now.getTime(), ranks: stageRanks }).map(flow => [
        flow.stageKey,
        flow,
      ])
    );

    /*
     * ── THE JOURNEY CARD'S PEOPLE, FROM THE ROWS ALREADY READ ─────────────────
     *
     * No new query for the people or the cohort: both are the census above and
     * the stage history above, read a second way. The one extra read is which
     * of the waiting people already got a booking link, so a card the owner
     * has handled stops asking (crm_activities, through the repository).
     */
    const waitingStageKeys = new Set(
      (pipelineStages || [])
        .filter((stage: any) => !JOURNEY_TERMINAL_TYPES.has(String(stage.stage_type ?? '')))
        .map((stage: any) => String(stage.stage_key))
    );
    const peopleByStage: Record<string, NonNullable<PipelineStageCount['people']>> = {};
    for (const [stageKey, rows] of Object.entries(waitingByStage)) {
      if (!waitingStageKeys.has(stageKey)) continue;
      /* `rows` is already sorted longest first, above. */
      peopleByStage[stageKey] = rows.slice(0, JOURNEY_PEOPLE_CAP).map(row => ({
        id: row.id,
        name: row.name,
        days: row.days,
      }));
    }

    const census: CensusRow[] = Object.entries(waitingByStage).flatMap(([stageKey, rows]) =>
      rows.filter(row => row.id).map(row => ({ id: row.id, stage: stageKey, days: row.days }))
    );
    const entryCohort = computeEntryCohort(stageMoves, census, stageRanks, { now: now.getTime() });
    const censusById = new Map(
      Object.values(waitingByStage).flatMap(rows => rows.filter(row => row.id).map(row => [row.id, row] as const))
    );
    const stillWaitingPeople: NonNullable<PipelineStageCount['cohort']>['still_waiting_people'] = (
      entryCohort?.stillWaitingIds ?? []
    )
      .slice(0, JOURNEY_PEOPLE_CAP)
      .map(id => censusById.get(id))
      .filter((row): row is { id: string; name: string; days: number } => Boolean(row))
      .map(row => ({ id: row.id, name: row.name, days: row.days }));

    const listedIds = Array.from(
      new Set([
        ...Object.values(peopleByStage).flatMap(list => list.map(p => p.id)),
        ...stillWaitingPeople.map(p => p.id),
      ])
    ).filter(Boolean);
    if (listedIds.length > 0) {
      /* `booking_link_chase` is the service's reminder claim, written beside
         `BOOKING_LINK_ACTIVITY` in `LeadBookingLinkService`. */
      const sentRead = await crmActivityRepository.answerActivitiesFor(user.id, listedIds, [
        BOOKING_LINK_ACTIVITY,
        'booking_link_chase',
      ]);
      if (sentRead.error) {
        requestLogger.warn({ err: sentRead.error }, 'Could not read booking-link sends; the journey card shows everyone as not yet written to');
      }
      const sentById = new Map<string, 'invite' | 'reminder'>();
      /*
       * EVER, separately. The service's claims are per contact for good: one
       * invitation and one reminder, whatever stage they were in
       * (`LeadBookingLinkService`, the claim read). The button has to follow
       * that, or it offers an invitation the service will answer "already
       * sent" and nothing goes out. `sent` above stays "since this stage",
       * which is only the card's handled label.
       */
      const invitedEver = new Set<string>();
      const remindedEver = new Set<string>();
      for (const row of sentRead.data ?? []) {
        if (!row.contact_id) continue;
        const kind = row.activity_type === 'booking_link_chase' ? 'reminder' : 'invite';
        (kind === 'reminder' ? remindedEver : invitedEver).add(row.contact_id);
        if (!row.activity_date) continue;
        /* Only a send since they entered this stage counts as handling THIS wait. */
        const enteredAt = enteredAtById.get(row.contact_id);
        const at = Date.parse(row.activity_date);
        if (enteredAt !== undefined && Number.isFinite(at) && at < enteredAt) continue;
        if (sentById.get(row.contact_id) !== 'reminder') sentById.set(row.contact_id, kind);
      }
      for (const list of [...Object.values(peopleByStage), stillWaitingPeople]) {
        for (const person of list) {
          const sent = sentById.get(person.id);
          if (sent) person.sent = sent;
          if (invitedEver.has(person.id)) person.invited_ever = true;
          if (remindedEver.has(person.id)) person.reminded_ever = true;
        }
      }
    }

    /* Every still-waiting person, not only the listed ones: the bar sums to the title. */
    const stillWaitingWait = waitBuckets(
      (entryCohort?.stillWaitingIds ?? []).map(id => censusById.get(id)?.days ?? 0)
    );

    // Build pipeline_stages array with counts
    const pipelineStagesWithCounts: PipelineStageCount[] = (pipelineStages || []).map((stage: any) => {
      const flow = flowByStage.get(stage.stage_key);
      return {
        stage_key: stage.stage_key,
        stage_label: stage.stage_label,
        color: stage.color || '#94A3B8',
        stage_type: stage.stage_type ?? null,
        count: stageCountMap[stage.stage_key] || 0,
        ...(flow ? { arrived: flow.arrived, moved_on: flow.movedOn, stuck: flow.stuck } : {}),
        ...(waitingSummary[stage.stage_key]?.total
          ? { waiting: waitingSummary[stage.stage_key] }
          : {}),
        ...(peopleByStage[stage.stage_key]?.length ? { people: peopleByStage[stage.stage_key] } : {}),
        ...(entryCohort && entryCohort.entryStage === stage.stage_key
          ? {
              cohort: {
                arrived: entryCohort.arrived,
                became_clients: entryCohort.becameClients,
                on_the_way: entryCohort.onTheWay,
                still_waiting: entryCohort.stillWaiting,
                too_new: entryCohort.tooNew,
                left: entryCohort.left,
                direct_to_client: entryCohort.directToClient,
                has_stages_between: entryCohort.hasStagesBetween,
                still_waiting_people: stillWaitingPeople,
                still_waiting_wait: {
                  recent: stillWaitingWait.recent,
                  over14: stillWaitingWait.over14,
                  over30: stillWaitingWait.over30,
                },
              },
            }
          : {}),
      };
    });

    // Count open days from business profile availability
    const countOpenDays = (availabilityRaw: Record<string, any> | string | null): number => {
      if (!availabilityRaw) return 0;

      // Handle case where availability is stored as JSON string
      let availability: Record<string, any>;
      if (typeof availabilityRaw === 'string') {
        try {
          availability = JSON.parse(availabilityRaw);
        } catch {
          return 0;
        }
      } else {
        availability = availabilityRaw;
      }

      const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

      // Count days that have slots
      const activeDays = dayNames.filter(day =>
        Array.isArray(availability[day]) && availability[day].length > 0
      );

      return activeDays.length;
    };

    // Extract business profile data
    const { data: businessProfile } = businessProfileResult;

    const openDaysCount = countOpenDays(businessProfile?.scheduling_availability);
    const hasPaidServices = (paidServicesCount || 0) > 0;

    // Three answers, all read from the services rather than asked.
    const shapes = (serviceShapes || []) as Array<{ service_name?: string | null; description?: string | null; is_scheduled?: boolean | null; collection?: string | null; price?: number | null; sale_mode?: string | null; status?: string | null }>;
    /*
     * The published subset, for the counts that describe what this account is
     * DOING. A draft must not move the settings tabs or raise the hours
     * question under a half-written thought — the argument `countServices`
     * records, which holds for these three and not for the money counts below.
     */
    const publishedShapes = shapes.filter(x => x.status === 'active');
    /** Services the website has nothing to say about. Published: nothing else is on it. */
    const servicesWithoutDescription = publishedShapes
      .filter(x => !x.description || x.description.trim().length === 0)
      .map(x => x.service_name || '')
      .filter(Boolean);
    const scheduledServicesCount = publishedShapes.filter(x => x.is_scheduled !== false).length;
    /* Drafts INCLUDED from here down. See the query. */
    const onlineServicesCount = shapes.filter(x => x.collection === 'online' && (x.price || 0) > 0).length;
    /*
     * ───────────────────────────────────────────────────────────────────────
     * A QUOTE IS AN INVOICED SERVICE. The same rule `countServices` applies.
     *
     * This read `collection === 'invoice' && price > 0` and nothing else,
     * while `businessShape.countServices` — the function every other surface
     * goes through — counts `sale_mode === 'proposal'` as well. Two
     * implementations of one question, and the dashboard had the wrong one.
     *
     * What it cost: a proposal has no collection and no price by design, so a
     * business selling quoted work scored zero invoiced and zero online
     * services. `moneyMoves` went false, `invoicing.applies` and
     * `payments.applies` both went false, the graph dropped both steps, and
     * the reach journey read the absence as "this business was never asked for
     * a way to be paid" — printing "Pay you · nothing you sell takes money" to
     * a contractor whose only live service bills by quote.
     *
     * `ProposalAcceptanceService.raiseInvoice` writes a `payment_invoices` row
     * the moment a client accepts, so acceptance IS a bill. That is why
     * `theGatesDoNotContradict` pins a quote as money moving, and why it has to
     * be counted here too.
     * ───────────────────────────────────────────────────────────────────────
     */
    const invoicedServicesCount = shapes.filter(
      x => x.sale_mode === 'proposal' || (x.collection === 'invoice' && (x.price || 0) > 0)
    ).length;

    // Get or generate user_code for lead capture links
    let userCode = businessProfile?.user_code || null;
    if (!userCode && businessProfile) {
      // Generate user_code if not set
      const userCodeResult = await businessProfileRepository.getUserCode(user.id);
      if (userCodeResult.data) {
        userCode = userCodeResult.data;
      }
    }

    // Check Stripe connection from multiple sources:
    // 1. stripe_connect_accounts table (Express/Standard accounts with onboarding completed)
    // 2. plugin_connections table (OAuth connected accounts)
    const { data: stripeConnectAccount } = stripeConnectResult;
    const { data: stripePluginConnection } = stripePluginResult;

    /**
     * Can this business be paid?
     *
     * One definition, shared with the charge paths, the refund path and the
     * public booking endpoints. There were three, and they disagreed: this one
     * read `onboarding_completed` — which is stored as `charges_enabled AND
     * payouts_enabled`, so it also refused a business whose money was merely
     * held pending verification — while the setup checklist used
     * `charges_enabled OR onboarding_completed`, which marked payments complete
     * for an account that could not charge at all.
     *
     * `charges_enabled` is Stripe's own answer to the only question being
     * asked, and it is the flag Stripe enforces when a charge is created.
     */
    const stripeCapability = await resolvePaymentCollectionCapability(supabaseServer, user.id);
    const stripeConnected = stripeCapability.canCollect;
    // Calendar sync status from business profile
    const calendarSynced = !!(businessProfile as any)?.calendar_sync_enabled;
    const calendarProvider = (businessProfile as any)?.calendar_sync_provider || null;

    // Calculate website stats
    const allPages = websitePages || [];
    const livePages = allPages.filter((p: any) => p.status === 'live');
    const hasLivePages = livePages.length > 0;
    /**
     * Whether this business wants a website at all.
     *
     * The presence mode is the business's own answer, given in onboarding, and
     * it overrules everything else: `booking_only` means a link they can paste
     * into WhatsApp and no site. The website capability is activated for
     * almost every account — it is what makes the builder available — so
     * reading it as "they want a site" told a business that had explicitly
     * declined one to go and publish it.
     *
     * A page that already exists still counts, whatever the mode says: someone
     * who has started building has changed their mind in the only way that
     * matters.
     */
    const presenceMode = (businessProfile as any)?.online_presence_mode ?? null;
    const wantsWebsite = allPages.length > 0
      || (presenceMode === 'booking_only' || presenceMode === 'none'
        ? false
        : activeCapabilityKeys.has('website'));

    // Can a client actually reach a booking page? Publishing a website is only
    // one of the three ways: a live landing page or an active smart link sells
    // just as well, and a business that took the smart-link route was being
    // told to build a site it does not need.
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * A SMART LINK ONLY COUNTS IF IT LEADS SOMEWHERE.
     *
     * `booking`, `form` and `payment` links are served by the platform itself —
     * `/go/{code}` resolves them whether or not the business has a website, so
     * they are a genuine way to be reached.
     *
     * A `landing` or `website` link points at one of this business's own pages,
     * and a page in draft is not served. Such a link is a dead end, and
     * counting it made the readiness chain state something it could not know:
     * "Clients can reach you", for a business whose site was never published
     * and whose only link led to it.
     *
     * `journeyReadiness` already names this case and declines to handle it —
     * "a link to an unpublished page is a different problem with a different
     * message" — and the message was never written. This is where it belongs,
     * because reachability is exactly the question being answered here.
     *
     * A null destination_type is treated as reachable: older links predate the
     * column, and calling a business unreachable on the strength of a missing
     * value is the worse error.
     */
    const PAGE_BACKED = new Set(['landing', 'website']);

    /*
     * A CONTACT FORM IS NOT A WAY TO BOOK OR BUY.
     *
     * `getOrCreateDefaultLinks` makes two links for every new account. The
     * booking link is born INACTIVE on purpose — there are no hours behind it
     * yet — but the contact form is born active. So a business that had just
     * finished onboarding, with nothing published and nothing configured, was
     * counted as reachable on the strength of a link the platform had created
     * for itself, and the whole readiness chain reported it done.
     *
     * The principle the booking link already follows: something the system
     * created on its own must never satisfy a readiness step on the owner's
     * behalf. A form collects a message; it does not let anyone see what is for
     * sale, pick a time, or pay. Those are what "clients can reach you" means
     * here, and they are what `booking` and `payment` links do.
     *
     * A `form` link still counts for everything else it is good for — it is
     * simply not evidence that this business is open.
     */
    const TRANSACTIONAL = new Set(['booking', 'payment']);
    const smartLinkRows = activeSmartLinkRows || [];

    const reachableSmartLinks = smartLinkRows.filter((link: { destination_type?: string | null }) => {
      const type = link.destination_type ?? '';
      // A link to one of this business's own pages is only a route in if that
      // page is actually published; otherwise it resolves to nothing.
      if (PAGE_BACKED.has(type)) return hasLivePages;
      return TRANSACTIONAL.has(type);
    });

    const activeSmartLinks = smartLinkRows.length;
    const hasSmartLinks = reachableSmartLinks.length > 0;

    // Does any plan actually intend to charge by itself?
    //
    // Read from `preferred_processor` alone. `allowed_processors` defaults to
    // every processor the platform supports, so treating "stripe is allowed" as
    // "stripe will be used" classified virtually every plan as automatic —
    // inferring an intention out of a default nobody chose.
    //
    // Either way this only decides whether a card processor is OFFERED. A plan
    // never makes one compulsory: instalments are a schedule, and a business
    // can invoice each one and take a transfer.
    const planKind: 'none' | 'manual' | 'automatic' = (() => {
      const plans = paymentPlans || [];
      if (plans.length === 0) return 'none';

      const chargesItself = plans.some(
        (plan: any) => plan.preferred_processor && plan.preferred_processor !== 'manual'
      );

      return chargesItself ? 'automatic' : 'manual';
    })();
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * ANY LIVE ROUTE IN COUNTS: a published site, a live landing page, or a
     * working smart link.
     *
     * This read `hasLivePages || (!wantsWebsite && hasSmartLinks)` — a smart
     * link only counted for a business that had DECLINED a website. The
     * intention was to keep nudging someone mid-build towards the site they
     * were working on rather than calling them done on the strength of a link.
     *
     * It misfired, because `wantsWebsite` is true the moment any page row
     * exists and onboarding creates a draft homepage for almost everybody. So a
     * business that published a booking link and never wanted a site at all was
     * told nobody could reach it — with a live, working link in its hands.
     * Reachability is a question about the client, and the client had a door.
     *
     * The case the old guard was written to prevent is already handled, one
     * block up: `reachableSmartLinks` drops any `landing`/`website` link whose
     * page is unpublished. A business whose every route in is shut therefore
     * has `hasSmartLinks === false` and is still, correctly, unreachable. The
     * `wantsWebsite` test was doing nothing for correctness and quite a lot of
     * harm.
     *
     * Finishing the site remains worth doing — but that is advice, and this
     * flag is a fact.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const isReachable = hasLivePages || hasSmartLinks;

    /*
     * The business's own address, from the one resolver.
     *
     * This read `${subdomain}.agentspilot.site` — a domain that appears nowhere
     * else in the product. The landing-page API built the same URL as
     * `${subdomain}.agentspilot.com`, and middleware actually served it from
     * `agentpilot.io`: three answers to one question, so at most one of them was
     * ever right. `custom_domain` is no longer consulted either; businesses do
     * not bring their own address.
     */
    let websiteUrl: string | undefined;
    const pageWithDomain = allPages.find((p: any) => p.subdomain);
    if (pageWithDomain?.subdomain) {
      websiteUrl = publicSiteUrl(String(pageWithDomain.subdomain));
    }

    /*
     * The draft WEBSITE, for the dashboard's one-click publish.
     *
     * `page_type === 'homepage'` matters: `allPages` holds landing pages too,
     * and without it the first draft landing page with a subdomain became what
     * the readiness card's "publish your website" published. A business with a
     * drafted campaign page and a drafted site would have put the campaign live
     * and reported the website done.
     *
     * A subdomain is still required — a page with no address cannot be served —
     * and when there is no such page the dashboard falls back to opening the
     * website editor, which is the right place to sort out an address anyway.
     */
    const draftPage = allPages.find(
      (p: any) => p.page_type === 'homepage' && p.status === 'draft' && p.subdomain
    );
    const draftPageId = draftPage?.id;

    // Has the business chosen a look of its own? The homepage carries the theme
    // the emails and invoice PDF are drawn from, so this is not only a website
    // question.
    // The business's own look first, a page's second.
    //
    // Read from the homepage alone, the design step could never complete for a
    // business without a website — the very businesses that now can set a look,
    // and whose invoices and emails use it.
    const themePage = allPages.find((p: any) => p.page_type === 'homepage') || allPages[0];
    const themeCustomized = isThemeCustomized(
      ((businessProfile as any)?.theme) ?? themePage?.theme
    );

    // === REVENUE BY SERVICE ===
    // One row per service, whatever the money came in through: a direct payment
    // or an invoice. An invoice settled through Stripe exists on both sides —
    // the transaction carries invoice_id — so those are counted once.
    //
    // An invoice names its service in service_id, or implies it through the
    // booking it was raised for. Plenty of money legitimately belongs to no
    // catalogue service — ad-hoc invoices, deposits, work billed one-off — and
    // older invoices predate the service_id column. None of it is guessed at
    // from line-item text; it collects in one unattributed row instead, so the
    // breakdown always adds up to the revenue shown above it.
    if (serviceRevenueTransactionsError || serviceRevenueInvoicesError) {
      requestLogger.warn({
        err: serviceRevenueTransactionsError || serviceRevenueInvoicesError
      }, 'Revenue-by-service source query failed; the breakdown will be short');
    }

    const serviceNameById = new Map<string, string>(
      (servicesForRevenue || []).map((s: { id: string; service_name: string }) => [s.id, s.service_name])
    );

    // Resolve the service for invoices that only know their booking.
    type RevenueInvoice = {
      id: string;
      service_id: string | null;
      booking_id: string | null;
      amount: number | string | null;
      status: string;
      refunded_amount?: number | string | null;
    };
    const revenueInvoices = (serviceRevenueInvoices || []) as RevenueInvoice[];

    /*
     * What each service LOST, beside what it earned.
     *
     * A service can be the best earner on the page and the worst offender
     * behind it: the owner sees "Massage ₪9,000" at the top of the table and
     * nothing says that ₪4,000 more was agreed for it and called off. Revenue
     * alone names the winners; this names where the business is leaking.
     *
     * Priced with `cancelledMoneyOf`, the rule the orders page writes money off
     * with, so a service's loss here and the page's total cannot disagree.
     *
     * Its own await rather than a slot in the positional `Promise.all` above —
     * a value whose resolved shape does not match its slot is `undefined` at
     * request time behind a clean typecheck and a clean build, which this file
     * has already demonstrated once.
     */
    type CancelledInvoice = RevenueInvoice & {
      refunded_amount: number | null;
      sent_at: string | null;
    };

    const { data: cancelledForServices, error: cancelledForServicesError } = await supabaseServer
      .from('payment_invoices')
      .select('id, service_id, booking_id, amount, status, refunded_amount, sent_at')
      .eq('user_id', user.id)
      .eq('status', 'cancelled')
      .gte('updated_at', periodStart);

    if (cancelledForServicesError) {
      requestLogger.warn(
        { err: cancelledForServicesError },
        'Could not read cancelled invoices for loss by service'
      );
    }

    const cancelledInvoices = (cancelledForServices || []) as CancelledInvoice[];
    const bookingServiceById = new Map<string, string>();

    /**
     * Learn which service each of these bookings names, into the shared map.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * A FUNCTION, BECAUSE THE MAP HAS TO BE FILLED TWICE.
     *
     * It used to be filled exactly once, from one population: the bookings of
     * invoices carrying no `service_id`. Five of them on the account this was
     * measured against.
     *
     * The payment-plan instalments are then attributed through the SAME map,
     * two hundred lines below — and they are not even fetched until after it
     * was built, so an instalment's booking could never have been in it. Every
     * lookup missed, `?? null` turned the miss into "this names no service",
     * and the money landed in the "Other" row of a table about what people buy.
     *
     * Measured live, 2026-11-03: ₪1,375 across four instalments filed as
     * unattributed, while all four bookings named a service perfectly well —
     * `d92aed46`, `d92aed46`, `f69ccbf0`, `5be8fe70`. The owner's reading was
     * the correct one: you cannot book without a service, and on that account
     * all 52 bookings have one. The report was wrong, not the data.
     *
     * So the lookup is a function and it is called for every booking this band
     * references, invoices and instalments alike. Already-known ids are not
     * re-fetched, so the second call is usually a no-op.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const learnBookingServices = async (bookingIds: (string | null | undefined)[]) => {
      const wanted = Array.from(new Set(
        bookingIds.filter((id): id is string => Boolean(id) && !bookingServiceById.has(id as string))
      ));
      if (wanted.length === 0) return;

      const { data: rows, error } = await supabaseServer
        .from('scheduling_bookings')
        .select('id, service_id')
        .eq('user_id', user.id)
        .in('id', wanted);

      if (error) {
        /* Said out loud. Silently, this is the bug above returning: money filed
           under "Other" with nothing anywhere to say why. */
        requestLogger.warn(
          { err: error, wanted: wanted.length },
          'Could not resolve bookings for revenue by service; their money will read as unattributed'
        );
        return;
      }

      (rows || []).forEach((b: { id: string; service_id: string | null }) => {
        if (b.service_id) bookingServiceById.set(b.id, b.service_id);
      });
    };

    /* An invoice that names only its booking — including a cancelled one,
       which would otherwise be written off against nothing. */
    await learnBookingServices(
      [...revenueInvoices, ...cancelledInvoices]
        .filter(inv => !inv.service_id && inv.booking_id)
        .map(inv => inv.booking_id)
    );

    const invoiceServiceId = (inv: RevenueInvoice): string | null =>
      inv.service_id || (inv.booking_id ? bookingServiceById.get(inv.booking_id) ?? null : null);

    const serviceRevenueMap: Record<string, { service_name: string; revenue: number; count: number; lost: number; refunded: number }> = {};
    const addServiceRevenue = (
      serviceId: string | null,
      amount: number | string | null,
      /* What came back out of it. Netted here rather than at each call site so
         a new source of revenue cannot be added without answering the
         question. */
      refunded: number | string | null = 0
    ) => {
      const key = serviceId || UNATTRIBUTED_SERVICE_ID;
      if (!serviceRevenueMap[key]) {
        serviceRevenueMap[key] = {
          // The client localizes the unattributed row; a service that has since
          // been deleted keeps its money but loses its name.
          service_name: serviceId ? serviceNameById.get(serviceId) || 'Unknown Service' : 'Other',
          revenue: 0,
          count: 0,
          lost: 0,
          refunded: 0
        };
      }
      // amount is DECIMAL and may arrive as a string.
      serviceRevenueMap[key].revenue += (Number(amount) || 0) - (Number(refunded) || 0);
      /* KEPT, not just subtracted. The netting above answers "what did this
         service earn"; this answers "how much came back", which the netted
         figure cannot be read backwards to find. Same source, so the two
         cannot drift. */
      serviceRevenueMap[key].refunded += Number(refunded) || 0;
      /* The COUNT is of payments, so a refund does not reduce it: the client
         did buy, and the row above already says what came back. */
      serviceRevenueMap[key].count += 1;
    };

    const invoiceById = new Map<string, RevenueInvoice>(revenueInvoices.map(inv => [inv.id, inv]));
    const settledInvoiceIds = new Set<string>();

    type RevenueTransaction = {
      service_id: string | null;
      invoice_id: string | null;
      amount: number | string | null;
      refunded_amount?: number | string | null;
    };

    /*
     * ───────────────────────────────────────────────────────────────────────────
     * AN INVOICE RAISED BEFORE THE WINDOW STILL NAMES THE SERVICE IT SOLD.
     *
     * `revenueInvoices` is filtered by the invoice's OWN `created_at`, which is
     * right for counting invoices and wrong for attributing payments. A client
     * settling in October an invoice raised in September is revenue in October:
     * the transaction is in the window, its invoice is not, so `invoiceById`
     * misses and the payment inherits no service at all.
     *
     * Measured live, 2026-11-03, on the 30-day window:
     *
     *   ₪300  paid 22 Oct  against INV-00015, raised 2 Oct  ("ייעוץ אישי")
     *   ₪300  paid 22 Oct  against INV-00014, raised 1 Oct  ("ייעוץ אישי")
     *
     * Both invoices name service `72a1ec8f` perfectly well. Both payments were
     * filed as "Other" — ₪600 of a service that has its OWN row three lines
     * above, so the same service appeared twice in one table, once named and
     * once not.
     *
     * So the invoices a payment REFERENCES are fetched by id, whatever their
     * age. For lookup only: they are never iterated as revenue of their own, so
     * nothing outside the window is counted. `settledInvoiceIds` and the
     * `revenueInvoices` loop below both stay exactly as they were.
     * ───────────────────────────────────────────────────────────────────────────
     */
    const missingInvoiceIds = Array.from(new Set(
      ((serviceRevenueTransactions || []) as RevenueTransaction[])
        .map(tx => tx.invoice_id)
        .filter((id): id is string => Boolean(id) && !invoiceById.has(id as string))
    ));

    if (missingInvoiceIds.length > 0) {
      const { data: olderInvoices, error: olderInvoicesError } = await supabaseServer
        .from('payment_invoices')
        .select('id, service_id, booking_id, amount, status, refunded_amount')
        .eq('user_id', user.id)
        .in('id', missingInvoiceIds);

      if (olderInvoicesError) {
        /* Said out loud: silently, this is the defect above returning, and its
           only symptom is money quietly filed under "Other". */
        requestLogger.warn(
          { err: olderInvoicesError, wanted: missingInvoiceIds.length },
          'Could not resolve the invoices some payments settle; their money will read as unattributed'
        );
      }

      (olderInvoices || []).forEach(inv => {
        invoiceById.set(inv.id as string, inv as unknown as RevenueInvoice);
      });

      /* And their bookings, for the ones that name only a booking — the same
         resolution the in-window invoices already get. */
      await learnBookingServices(
        (olderInvoices || [])
          .filter(inv => !inv.service_id && inv.booking_id)
          .map(inv => inv.booking_id as string)
      );
    }

    ((serviceRevenueTransactions || []) as RevenueTransaction[]).forEach(tx => {
      const linkedInvoice = tx.invoice_id ? invoiceById.get(tx.invoice_id) : undefined;
      if (linkedInvoice) settledInvoiceIds.add(linkedInvoice.id);
      // A payment raised against an invoice inherits that invoice's service.
      addServiceRevenue(
        tx.service_id || (linkedInvoice ? invoiceServiceId(linkedInvoice) : null),
        tx.amount,
        tx.refunded_amount
      );
    });

    revenueInvoices.forEach(inv => {
      if (settledInvoiceIds.has(inv.id)) return; // already counted as its transaction
      addServiceRevenue(invoiceServiceId(inv), inv.amount, inv.refunded_amount);
    });

    /*
     * AND THE PLAN STAGES NOTHING ELSE IN HERE CAN SEE.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * This band's basis is "collected PLUS still owed, service-attributable" —
     * but it read `payment_transactions` and `payment_invoices` and nothing
     * else. A stage of a payment plan that has been agreed and not yet billed
     * exists in `payment_plan_installments` and NOWHERE ELSE: no invoice has
     * been raised for it and no card has been charged.
     *
     * Measured on one account: ₪1,375 of agreed money absent from a card that
     * claims to include what is owed. It is the same omission, in the same
     * file, that the late-money tile had — see
     * `lateMoneyAgreesWithTheOrdersPage.guard.test.ts`, which was written when
     * that tile under-reported by ₪1,200 over three stages. The fix landed
     * there and not here.
     *
     * `invoice_id is null` and no transaction, for the reason the owed total
     * already gives: a billed stage IS the invoice, and counting both reports
     * the same money twice. Attributed through the booking, since a stage
     * carries no service of its own.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const { data: serviceOwedStages, error: serviceStagesError } = await supabaseServer
      .from('payment_plan_installments')
      .select('amount, booking_id, transaction_id')
      .eq('user_id', user.id)
      .in('status', ['pending', 'overdue'])
      .is('invoice_id', null)
      .gte('created_at', periodStart);

    if (serviceStagesError) {
      /* Said out loud rather than swallowed: silently, this band goes back to
         under-reporting agreed money with nothing to show it had. */
      requestLogger.warn(
        { err: serviceStagesError },
        'Could not read plan stages for the services band'
      );
    }

    /*
     * THE LOOKUP THESE STAGES ARE ABOUT TO USE, FILLED FIRST.
     *
     * Without this the map holds only the bookings of service-less invoices,
     * which a stage's booking is essentially never one of — so every stage
     * missed and its money was filed as "Other" against a booking that named
     * its service all along. See `learnBookingServices`.
     *
     * Only the stages that will actually be counted: one already settled by a
     * charge was counted as that transaction, and one with no booking is not
     * counted at all, so neither needs resolving.
     */
    await learnBookingServices(
      (serviceOwedStages || [])
        .filter(stage => !stage.transaction_id)
        .map(stage => stage.booking_id)
    );

    (serviceOwedStages || []).forEach(stage => {
      // A stage already settled by a charge is that transaction, counted above.
      if (stage.transaction_id) return;

      /*
       * A STAGE WITH NO BOOKING IS DELIBERATELY NOT COUNTED.
       *
       * ───────────────────────────────────────────────────────────────────────
       * Not because it is not real money — it is — but because the money page
       * cannot see it either: `buildMoneyItems` groups by booking, so a stage
       * with none has no row to belong to. Counting it HERE and not there is
       * how this band came to disagree with the money page in the first place,
       * which is the whole defect being fixed.
       *
       * Measured on one account: four such stages worth ₪1,300, all belonging
       * to Stripe payment plans whose `payment_plan_subscriptions` row was
       * written with `booking_id` null. That is a data fault in the plan
       * creation path, and it is the thing to fix — not papered over by two
       * screens counting it differently.
       *
       * It also has no service to be attributed to: a stage carries none and
       * the booking is where one would come from, so it could only ever land
       * in the "Other" row of a table about what people buy.
       * ───────────────────────────────────────────────────────────────────────
       */
      if (!stage.booking_id) return;

      addServiceRevenue(bookingServiceById.get(stage.booking_id) ?? null, stage.amount);
    });

    /*
     * And what each service lost, onto the row it already has.
     *
     * `addServiceRevenue` is not reused: a write-off is not revenue and must
     * not move `count`, which the table heads as payments. A service with one
     * payment and three cancellations should read "1", not "4".
     *
     * The full rule, not the shortcut the all-time figure takes: the real
     * `sent_at` and whether a booking stands behind it, so a binned draft is
     * worth nothing here exactly as it is everywhere else.
     */
    const addServiceLoss = (serviceId: string | null, amount: number) => {
      if (amount <= 0) return;
      const key = serviceId || UNATTRIBUTED_SERVICE_ID;
      if (!serviceRevenueMap[key]) {
        serviceRevenueMap[key] = {
          service_name: serviceId ? serviceNameById.get(serviceId) || 'Unknown Service' : 'Other',
          revenue: 0,
          count: 0,
          lost: 0,
          /* A service known only by what it lost refunded nothing, which is a
             real zero rather than an unknown: this row was built here, so
             there is no earlier figure it could be missing. */
          refunded: 0,
        };
      }
      serviceRevenueMap[key].lost += amount;
    };

    cancelledInvoices.forEach(inv => {
      addServiceLoss(
        invoiceServiceId(inv),
        cancelledMoneyOf({
          status: inv.status,
          amount: inv.amount ?? 0,
          refunded: inv.refunded_amount,
          sentAt: inv.sent_at ?? null,
          backedByBooking: Boolean(inv.booking_id),
        })
      );
    });

    // Biggest service first, with the unattributed row pinned last however large
    // it is — it is a remainder, not a service competing for the top of the list.
    /*
     * HOW MANY TIMES EACH SERVICE WAS BOOKED. Not how many payments it took.
     *
     * `count` beside it is payments — "transactions plus unsettled invoices" —
     * and a service paid in three instalments counts three times there. That is
     * the right number for a money column and the wrong one for "what people
     * buy", where an owner is asking how many people bought the thing.
     *
     * Cancelled bookings are left out, to agree with the revenue in the same
     * row: that figure is net of refunds and a cancelled booking's money is
     * reported as `lost`, not as revenue. Counting it as an order would make
     * the two halves of one row describe different businesses.
     *
     * Grouped here rather than in SQL because PostgREST cannot GROUP BY, which
     * is the same reason every other per-key total on this route is summed in
     * TypeScript.
     */
    const { data: bookedRows, error: bookedError } = await supabaseServer
      .from('scheduling_bookings')
      /* Neither `start_time` nor `booking_source` is displayed; together they
         are how a package's purchase row is told from an order. See the loop. */
      .select('service_id, status, start_time, booking_source')
      .eq('user_id', user.id)
      .gte('created_at', periodStart);

    if (bookedError) {
      /* Degraded, never fatal: the money in this table is the point, and a
         missing order count must not cost the owner the whole report. */
      logger.warn({ err: bookedError, userId: user.id }, 'Could not read the per-service booking count');
    }

    const bookedByService = new Map<string, number>();
    for (const booking of bookedRows || []) {
      if (booking.status === 'cancelled') continue;
      /*
       * ───────────────────────────────────────────────────────────────────────
       * A PACKAGE'S PURCHASE ROW IS NOT A SECOND ORDER.
       *
       * Accepting a quote for a package writes a `scheduling_bookings` row with
       * NO TIME — `ProposalAcceptanceService.createPackageMeetings` says so
       * outright: "this row is the purchase, not a meeting" — and hangs the
       * agreed sessions off it as `scheduling_meetings`.
       *
       * Nothing draws that row. The contact drawer deliberately reparents its
       * meetings onto the journey the quote came out of, because flat it showed
       * a second card reading "Waiting for a quote" on the very thing a quote
       * had just created. The diary has nothing to draw either, there being no
       * hour to draw it at.
       *
       * This count simply counted rows, so a client who booked one consultation
       * and bought one package read as 2 under a column headed Bookings — while
       * the owner, looking at that same client in the drawer, could see only
       * one. Reported exactly that way.
       *
       * ── WHY THE TEST IS THE SOURCE AND NOT MERELY THE MISSING TIME ─────────
       *
       * Because a timeless booking is usually a perfectly real order. A service
       * with `is_scheduled: false` — a product, a job the owner schedules
       * themselves — is sold without an hour, and on the reporting account six
       * of the eight rows in this column were exactly that. Skipping every
       * timeless row took the total from 8 to 2 and deleted a working business's
       * orders from its own report. Measured before this was written.
       *
       * `booking_source: 'proposal'` is the narrow thing that is true of a
       * package container and of nothing else: it is written at one place in the
       * codebase, inside `createPackageMeetings`, and always with a null time.
       *
       * WHAT THIS COSTS, so it is not rediscovered as a bug: a package sold COLD
       * — quoted with no booking behind it — has only its container, and that
       * container stops being counted here. Its money is unaffected and its
       * meetings were never in this column to begin with. The alternative is to
       * count the container's meetings, which is a better number and a larger
       * change: it would make this column disagree with band 4, which counts
       * appointments the same way this one now does.
       * ───────────────────────────────────────────────────────────────────────
       */
      if (booking.booking_source === 'proposal' && !booking.start_time) continue;
      const key = booking.service_id || UNATTRIBUTED_SERVICE_ID;
      bookedByService.set(key, (bookedByService.get(key) ?? 0) + 1);
    }

    const serviceRevenueArray = Object.entries(serviceRevenueMap)
      .map(([service_id, data]) => ({
        service_id,
        service_name: data.service_name,
        revenue: data.revenue,
        count: data.count,
        /* Orders, not payments. See the note where this map is built. */
        booked: bookedByService.get(service_id) ?? 0,
        lost: Math.round(data.lost * 100) / 100,
        /* Rounded the same way `lost` is: both are sums of DECIMAL columns
           that arrive as strings, and a cent of float drift in a money column
           is the kind of thing an owner notices and nobody can explain. */
        refunded: Math.round(data.refunded * 100) / 100
      }))
      .sort((a, b) => {
        if (a.service_id === UNATTRIBUTED_SERVICE_ID) return 1;
        if (b.service_id === UNATTRIBUTED_SERVICE_ID) return -1;
        return b.revenue - a.revenue;
      });

    // What the service rows add up to. This is the same money already counted in
    // payments.revenue_30d, sliced by service — reporting it under `scheduling`
    // as well is a second view of it, not a second amount to be added anywhere.
    const serviceRevenueTotal = serviceRevenueArray.reduce((sum, s) => sum + s.revenue, 0);

    // Started well above so it overlapped the analytics and milestone fetches.
    const profileReadiness = await profileReadinessPromise;

    // 7. Build capability stats object
    // A capability is "active" if:
    // - It's a core capability (is_core=true in capabilities table), OR
    // - It's in user_capabilities with is_active=true, OR
    // - It has data (for capabilities that auto-activate on first use)
    const stats: CapabilityStats = {
      business_shape: {
        plans: planKind,
        payment_mode: (businessProfile as any)?.payment_mode ?? null,
        collection_method: (businessProfile as any)?.collection_method ?? null,
        online_presence_mode: presenceMode,
        /*
         * Both are REAL now, and this comment used to say the opposite.
         *
         * It warned that they would be null until
         * `20261105_own_site_and_lead_arrival.sql` was applied, and that
         * omitting them from the select was deliberate. Both halves are now
         * out of date: the migration has landed — `has_website` and
         * `leads_arrive_by_email` are both `boolean` on `business_profiles` in
         * the live database, verified 2026-12-04 — and the select above asks
         * for them, with its own comment saying why that became safe.
         *
         * Left stale, this was worse than no comment: it told a reader that two
         * working fields were inert, next to the only code that reads them.
         *
         * The hazard it describes is still real and still worth knowing. The
         * select fetches a NAMED COLUMN LIST, so naming a column that does not
         * exist makes PostgREST reject the WHOLE select with 42703, and the
         * error is discarded at the destructure below — which once made every
         * business look like it had no working hours, because
         * `scheduling_availability` went down with it.
         */
        has_own_website: (businessProfile as any)?.has_website ?? null,
        leads_arrive_by_email: (businessProfile as any)?.leads_arrive_by_email ?? null,
        has_priced_services: hasPaidServices,
      },
      website: {
        status: activeCapabilityKeys.has('website') ? 'active' : 'inactive',
        visitors_30d: websiteVisitors30d,
        bookings_30d: websiteBookings30d || 0,
        page_count: allPages.length,
        wants_website: wantsWebsite,
        has_live_pages: hasLivePages,
        is_reachable: isReachable,
        has_smart_links: hasSmartLinks,
        /*
         * The owned surfaces, counted apart.
         *
         * `has_live_pages` is true for a site OR a landing page, which is the
         * right test for "can a client reach you" and the wrong one for naming
         * what they reach. A business whose only live page is a landing page
         * was shown a row that said "Website" — claiming something it does not
         * have, and hiding the thing it does.
         *
         * `page_type` is already in the select above, so this costs no query.
         */
        live_website_count: livePages.filter((p: any) => p.page_type === 'homepage').length,
        live_landing_count: livePages.filter((p: any) => p.page_type === 'landing').length,
        smart_links_count: activeSmartLinks || 0,
        /*
         * Built but not published — a different prompt from having nothing.
         *
         * Offering "create a landing page" to a business that already wrote one
         * and left it in draft is the platform failing to look. The panel says
         * "publish" instead, which is one click from done.
         */
        draft_website_count: allPages.filter(
          (p: any) => p.page_type === 'homepage' && p.status !== 'live'
        ).length,
        draft_landing_count: allPages.filter(
          (p: any) => p.page_type === 'landing' && p.status !== 'live'
        ).length,
        theme_customized: themeCustomized,
        url: websiteUrl,
        draft_page_id: draftPageId, // For quick publish from dashboard
        // Detailed breakdown
        visitors_7d: websiteVisitors7d,
        visitors_today: websiteVisitorsToday,
        form_submissions_30d: formSubmissions30d || 0,
        // Milestone data
        first_visitor_date: firstVisitorDate,
        first_visitor_source: firstVisitorSource,
      },
      crm: {
        // Core capability - always active
        status: activeCapabilityKeys.has('crm') ? 'active' : 'inactive',
        total_contacts: totalContacts || 0,
        new_this_week: newContactsThisWeek || 0,
        self_arrived_this_week: selfArrivedThisWeek,
        became_clients_this_week: becameClientsThisWeek || 0,
        went_quiet: wentQuietCount,
        pipeline_stages: pipelineStagesWithCounts,
        // Detailed breakdown
        contacts_by_source: contactsBySourceArray,
        active_leads: activeLeads || 0,
        active_clients: activeClients || 0,
        // Milestone data
        first_contact_date: firstContactDate,
      },
      scheduling: {
        // Core capability - always active
        status: activeCapabilityKeys.has('scheduling') ? 'active' : 'inactive',
        bookings_30d: bookings30d || 0,
        upcoming_count: upcomingBookings || 0,
        appointments_next_7d: appointmentsNext7d || 0,
        services_count: servicesCount || 0,
        active_services_count: activeServicesCount || 0,
        scheduled_services_count: scheduledServicesCount,
        online_services_count: onlineServicesCount,
        invoiced_services_count: invoicedServicesCount,
        catalogue_services_count: shapes.length,
        services_without_description: servicesWithoutDescription,
        open_days_count: openDaysCount,
        stripe_connected: stripeConnected,
        calendar_synced: calendarSynced,
        calendar_provider: calendarProvider,
        /*
         * Complete means a client could receive it: switched on AND published.
         *
         * This read `is_enabled` alone, which marked the step done for a
         * business whose only form was an unread draft — the readiness card
         * said "configured" about something that sends nobody anything.
         */
        intake_enabled:
          !!intakeSettingsResult?.data?.is_enabled && !!intakePublishedResult?.data,
        // Written, not yet approved. The card turns this into "review and
        // publish" rather than "set up".
        intake_draft_pending:
          !!intakeDraftResult?.data && !intakePublishedResult?.data,
        intake_published: !!intakePublishedResult?.data,
        // Weekly comparison
        bookings_this_week: bookingsThisWeek || 0,
        bookings_last_week: bookingsLastWeek || 0,
        /*
         * Counted off the same pass that priced them — same filter, same
         * period, no extra query. `sources` records where each booking's price
         * came from, so its values add up to the bookings considered,
         * including the ones no price could be found for.
         */
        bookings_placed_this_week: Object.values(bookedValueThisWeekData.sources).reduce(
          (total, n) => total + n,
          0
        ),
        clients_booked_this_week: clientsBookedThisWeek,
        // Detailed breakdown
        confirmed_30d: bookingStatusCounts.confirmed,
        completed_30d: bookingStatusCounts.completed,
        cancelled_30d: bookingStatusCounts.cancelled,
        /*
         * Missed appointments split by whether anything was done about them.
         *
         * No aggregate could separate these before `replaces_meeting_id`: on a
         * package with two missed sessions, one made up and one still waiting
         * on the client, both read identically through any count. The second
         * number is the one that is actually work outstanding.
         */
        no_show_made_up_30d: bookingsByStatus?.no_show_made_up ?? 0,
        no_show_outstanding_30d: bookingsByStatus?.no_show_outstanding ?? 0,
        no_show_30d: bookingStatusCounts.no_show,
        // What the service_revenue rows below add up to — the same money as
        // payments.revenue_30d, restricted to what could be tied to a service.
        total_revenue_30d: serviceRevenueTotal,
        // Value of what was booked (ordered), paid or not — priced from the
        // service. Distinct from total_revenue_30d above, which is money billed
        // or collected rather than ordered.
        booked_value_this_week: bookedValueThisWeek,
        booked_value_last_week: bookedValueLastWeek,
        booked_value_period: bookedValuePeriod,
        /*
         * The period's booked value kept apart by currency, and the label that
         * belongs on the single figure above.
         *
         * `booked_value_period` is the largest currency's total, not a sum of
         * all of them — no rate in this platform may convert money, so a
         * business billing in two currencies gets one honest number and the
         * rest here, rather than an addition that means nothing.
         */
        booked_value_by_currency: bookedValuePeriodData.byCurrency,
        booked_value_currency: bookedValuePeriodData.primaryCurrency,
        // Revenue by service
        service_revenue: serviceRevenueArray,
        // Milestone data
        first_booking_date: firstBookingDate,
        // first_booking_amount removed - total_amount no longer on scheduling_bookings
      },
      // The two readiness steps configured in user settings. Omitted entirely
      // when the fields could not be read, so the dashboard can tell "not done"
      // apart from "not known" and hide the chips rather than nag wrongly.
      ...(profileReadiness ? { profile_readiness: profileReadiness } : {}),
      // Social and analytics accounts the user has opted into having analysed.
      // Drives the readiness chips; absent rows simply mean "not connected".
      channels: (() => {
        const rows = channelConnectionsResult?.data ?? [];
        const enabled = rows.filter(c => c.insights_enabled);
        const staleBefore = Date.now() - 48 * 60 * 60 * 1000;

        const forPlatform = (platform: string) => {
          const row = enabled.find(c => c.platform === platform);
          if (!row) return null;
          const syncedAt = row.last_synced_at ? new Date(row.last_synced_at).getTime() : 0;
          return {
            account_name: row.account_name,
            // Only set on a successful sync, so a repeatedly failing connection
            // must not read as "still fetching" indefinitely.
            is_backfilling: !row.backfill_completed_at && !row.last_sync_error,
            // Meta tokens are long-lived but not refreshable, so connections do
            // expire — surfaced as a reconnect prompt rather than silent staleness.
            needs_reconnect: !!row.last_sync_error || (syncedAt > 0 && syncedAt < staleBefore),
          };
        };

        return {
          meta: forPlatform('facebook_page'),
          instagram: forPlatform('instagram'),
          google_analytics: forPlatform('ga4'),
          google_business_profile: forPlatform('google_business_profile'),
        };
      })(),
      payments: {
        // Core capability - always active
        status: activeCapabilityKeys.has('payments') ? 'active' : 'inactive',
        // Total revenue = paid + owed (pending invoices).
        // The by-service breakdown is a view over these same transactions and
        // invoices, never a third source, so it is not added here.
        revenue_30d: paymentTransactionsRevenue30d + invoiceRevenue30d + totalOwedAmount,
        /*
         * What the money actually did this period.
         *
         * `revenue_30d` above is collected PLUS owed — a forecast, not takings —
         * and it is what several cards already read, so it is left alone. These
         * three are the accounting view: what came in, what went back, and the
         * difference.
         */
        gross_revenue_30d: Math.round(grossRevenue30d * 100) / 100,
        refunds_amount_30d: Math.round(refundsAmount30d * 100) / 100,
        net_revenue_30d: netRevenue30d,
        /*
         * What Stripe kept, and what the business actually banked.
         *
         * No fee column existed anywhere before this, so every figure this
         * endpoint returned was what the CLIENT paid. On a ₪200 card payment
         * that overstates the business's takings by about ₪6.30 — and a refunded
         * payment by the whole fee, since Stripe does not give it back.
         */
        processor_fees_30d: fees30d.total,
        /*
         * How many payments the fee is actually known for.
         *
         * Published rather than hidden: fees are backfilled from Stripe, so a
         * business mid-backfill would otherwise see a suspiciously small fee
         * total with nothing saying why.
         */
        processor_fees_known: fees30d.known,
        processor_fees_unknown: fees30d.unknown,
        /** Fees already paid on money that was then refunded, and not returned. */
        refund_fees_kept_30d: Math.round(refundFeesKept30d * 100) / 100,
        /** gross − refunds − fees. What the bank balance actually moved by. */
        banked_revenue_30d: Math.round((netRevenue30d - fees30d.total) * 100) / 100,
        /** The same three per currency, since only these may honestly be added. */
        revenue_by_currency: revenueCurrencies.map(row => ({
          ...row,
          refunds_issued: Math.round((refundsByCurrency[row.currency] ?? 0) * 100) / 100,
        })),
        /*
         * WHICH CURRENCY THE FIGURES ABOVE ARE IN.
         *
         * Every total on this response is a bare number, and the dashboard was
         * stamping a symbol on it chosen from the UI LANGUAGE — Hebrew meant
         * shekels. A business billing in dollars and working in Hebrew read
         * every figure as ₪, so $523 refunded appeared as ₪523. Not a
         * conversion: a mislabel, and at roughly 3.7 to 1 it is not a small one.
         *
         * The currency of money is a property of the money. This reports the
         * one the period's revenue is actually in — the largest by gross where
         * a business bills in more than one, since the totals above are already
         * summed and a single label is the only honest thing to put on them.
         * `revenue_by_currency` remains the answer for anyone who needs them
         * kept apart.
         *
         * Null when nothing was collected: there is no currency to name, and
         * the caller should fall back to its own default rather than be handed
         * a guess.
         */
        primary_currency:
          revenueCurrencies.length > 0
            ? revenueCurrencies.reduce((biggest, row) =>
                row.gross > biggest.gross ? row : biggest
              ).currency
            : null,
        // Revenue already collected (paid)
        revenue_paid_30d: paymentTransactionsRevenue30d + invoiceRevenue30d,
        // Revenue owed: unpaid invoices AND unpaid plan installments. An
        // installment is owed money that is not an invoice, and counting only
        // invoices reported a live payment plan as nothing outstanding.
        revenue_owed_30d: totalOwedAmount,
        /** Quoted, sent, and not yet accepted or declined. All time. */
        open_proposals_amount: Math.round(openProposalsAmount * 100) / 100,
        open_proposals_count: openProposalsCount,
        /** The plan half of what is owed, so a caller can name it separately. */
        plan_owed_amount: planOwedAmount,
        plan_pending_count: planPendingCount,

        // Revenue by origin, each payment counted once. These three add up to
        // `revenue_30d`, which the two-row breakdown they replace did not.
        source_direct_amount: directCollected,
        source_direct_count: directPayments.length,
        source_invoices_paid: invoiceCollected + invoiceRevenue30d,
        source_invoices_outstanding: pendingInvoicesAmount,
        source_plans_paid: planCollected,
        source_plans_outstanding: planOwedAmount,
        // Revenue breakdown by source. Read by the reports page's financial detail.
        transactions_revenue_30d: paymentTransactionsRevenue30d,
        invoices_paid_amount_30d: invoiceRevenue30d,
        pending_invoices: pendingInvoices || 0,
        pending_invoices_amount: pendingInvoicesAmount,
        // Weekly comparison - includes payment transactions + booking revenue + paid invoices
        revenue_this_week: revenueThisWeek,
        payments_received_this_week: paymentsReceivedThisWeek,
        revenue_last_week: revenueLastWeek,
        // Detailed breakdown
        successful_transactions_30d: transactionCounts.succeeded,
        failed_transactions_30d: transactionCounts.failed,
        /** Charges the processor accepted, refunded ones included. */
        charged_transactions_30d: chargedTransactions30d,
        /*
         * How many refunds were ISSUED, not how many transactions ended up
         * fully refunded.
         *
         * This counted `status === 'refunded'`, which only a FULL refund
         * produces — so a month of partial refunds reported zero, and a
         * transaction refunded twice counted once. The ledger has one row per
         * refund, which is the thing being counted.
         */
        refunded_30d: (refundLedger30d ?? []).length,
        lost_potential_amount: lostPotentialAmount,
        lost_potential_count: lostPotentialCount,
        /*
         * The two halves, so the card can name them.
         *
         * A plan period with no invoice of its own is real cancelled money and
         * the ONLY part the orders page cannot see — that list reads invoices.
         * Reporting one combined count left the two figures looking like they
         * should match when they never could.
         */
        lost_potential_invoice_count: cancelledInvoicesResult.data?.length || 0,
        lost_potential_plan_count: cancelledStagesResult.data?.length || 0,
        lost_potential_plan_amount: Math.round(lostFromStages * 100) / 100,
        invoices_sent_30d: invoiceCounts.sent,
        invoices_paid_30d: invoiceCounts.paid,
        /*
         * Invoices AND plan periods, because both are money the client owes
         * past its date. The orders page has always counted both; this tile
         * counted only the first and read ₪1,200 light on a live account.
         */
        invoices_overdue: (overdueInvoices || 0) + planLateCount,
        invoices_overdue_amount: (overdueInvoicesAmount || 0) + planLateAmount,
        /* The split, so the tile can say what the number is made of rather
           than calling three plan stages "invoices". */
        invoices_overdue_invoice_count: overdueInvoices || 0,
        invoices_overdue_plan_count: planLateCount,
        average_invoice_amount: averageInvoiceAmount,
      },
      email_automation: {
        // Core capability - always active
        status: activeCapabilityKeys.has('email_automation') ? 'active' : 'inactive',
        emails_sent_30d: emailsSent30d || 0,
        active_sequences: activeSequences || 0,
      },
      campaigns: {
        status: activeCapabilityKeys.has('campaigns') ? 'active' : 'inactive',
        active_campaigns: 0, // Campaigns not yet implemented
        leads_30d: 0,
      },
      automation_engine: {
        // Always active - this is the core platform feature (AI agents)
        status: 'active',
        workflows_count: workflowsCount || 0,
        executions_30d: executions30d || 0,
      },
    };

    requestLogger.info(
      { userId: user.id, stats },
      'Business OS stats fetched'
    );

    return NextResponse.json({
      success: true,
      stats,
      // Lead capture data for LeadCaptureLinks component
      userCode,
      hasPaidServices,
    });

  } catch (error) {
    requestLogger.error({ err: error }, 'Failed to fetch Business OS stats');
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
        details: process.env.NODE_ENV === 'development' ? (error as Error).message : undefined
      },
      { status: 500 }
    );
  }
}
