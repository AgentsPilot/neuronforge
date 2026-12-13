/**
 * The money list, grouped on the server.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS A SERVER ENDPOINT AND NOT CLIENT-SIDE GROUPING
 *
 * The CRM drawer groups invoices and payments in the browser, which is correct
 * there: one contact's money is small enough to fetch whole, so every invoice
 * and every payment that settles it are both present.
 *
 * At business scale they are not. Both list components paginate server-side at
 * ten rows a page, and grouping across two independently paginated sources is
 * wrong in a way that looks right: if INV-00005 is on page 1 of invoices while
 * the transaction that settled it is on page 3 of transactions, the grouped row
 * shows "awaiting payment" for money that has already arrived. That is the exact
 * class of false statement this whole area of work exists to remove.
 *
 * So the grouping happens where both sides are visible at once — here — and the
 * page window is applied to the GROUPED items rather than to either source.
 *
 * It reuses `buildMoneyItems`, the same pure function the drawer uses, so the
 * two surfaces cannot drift into disagreeing about what a client has paid.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   GET /api/payments/money?limit=20&offset=0&filter=unpaid
 *
 * @module app/api/payments/money
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { supabaseServer } from '@/lib/supabaseServer';
import { businessDayFor, resolveBusinessTimezone } from '@/lib/business-os/businessDay';
import { parseMoneySearch, matchesTerms } from '@/lib/payments/moneySearchTerms';
import { lendPlanChargesTheirBooking, type PlanPeriodChargeLink } from '@/lib/payments/planChargeBooking';
import { schedulingBookingRepository } from '@/lib/repositories/SchedulingRepository';
import { proposalRepository } from '@/lib/repositories/ProposalRepository';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { agentCoverage } from '@/lib/business-os/gaps/coverage';
import { invoiceChaseOrder } from '@/lib/business-os/jobs/senderOrder';
import { overdueMilestones } from '@/lib/payments/overdueMilestones';
import { DEFAULT_DAYS_BEFORE_DUE } from '@/lib/payments/reminderSchedule';
import type { StoryReminders } from '@/lib/payments/moneyStory';
import {
  buildMoneyItems,
  isLateEntry,
  isLatePeriod,
  itemFlow,
  outstandingOf,
  todayKey,
  totalMoney,
  type MoneyItem,
  type MoneyPlan,
} from '@/lib/payments/moneyItems';

const logger = createLogger({ module: 'MoneyListAPI' });

/**
 * How much money is read before grouping.
 *
 * Grouping needs both sides of a pairing in memory, so this cannot be the page
 * size — it has to cover everything that could belong to a row on the page. A
 * cap is still required, because an unbounded read is how a report takes the
 * database down.
 *
 * 2,000 records covers any realistic small business's history. When it is
 * exceeded the response says so via `truncated`, rather than quietly showing a
 * shorter list and letting the totals under-report.
 */
const GROUPING_CAP = 2000;

const QuerySchema = z.object({
  /*
   * Raised from 100 for the EXPORT.
   *
   * The whole filtered set already exists in memory here — the response slices
   * a page out of `sorted` — and the underlying reads are bounded by
   * GROUPING_CAP regardless, so this cannot return more than that whatever is
   * asked for. The old ceiling meant the orders page's "Export all orders"
   * could only ever save one page, and said nothing about the rest.
   */
  limit: z.coerce.number().int().min(1).max(GROUPING_CAP).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  contact_id: z.string().uuid().optional(),
  /**
   * The window the EVENT figures describe. `YYYY-MM-DD`, inclusive of `from`
   * and exclusive of `to`.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * WHY THIS IS OPTIONAL, AND WHY IT ONLY TOUCHES SOME FIGURES
   *
   * This route had no period at all: the orders page has always described ALL
   * TIME, while the reports page describes a selected week, month or year. The
   * two could never agree, and nothing on either screen said so. Omitted, the
   * behaviour is exactly what it was, so the orders page is untouched.
   *
   * It governs only what HAPPENED in the window — money collected, refunded or
   * written off. It deliberately does NOT touch what is owed: a debt is not an
   * event with a date, it is a state that is true now. "₪3,600 is owed to you"
   * does not become less true because you asked about October, and a figure
   * that shrank when the reader changed the period would be describing the
   * reader's question rather than the business.
   *
   * `periodTotals` carries the first kind, `totals` the second. A caller that
   * asks for neither gets today's behaviour in both.
   * ───────────────────────────────────────────────────────────────────────────
   */
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  filter: z
    .enum(['all', 'unpaid', 'overdue', 'paid', 'refunded', 'plans', 'draft', 'cancelled'])
    .default('all'),
  search: z.string().max(200).optional(),
  sort: z.enum(['date', 'amount', 'client', 'status']).default('date'),
  /**
   * Which kind of row the page window is cut from.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE PAGE WINDOW HAS TO BE CUT PER KIND, OR THE VIEW LIES.
   *
   * The two kinds are shown as two views — a booking CONTAINS its money, an
   * invoice with no booking IS the money — but the split used to happen in the
   * browser, over the ten rows this endpoint had already chosen. So each view
   * showed its share of one mixed page: with 19 bookings and 3 standalone
   * invoices, page 2 held ten bookings and nothing else, and "invoices without
   * an order" rendered empty while the pager still offered three pages. Page 3
   * was the mirror image, with the orders view blank.
   *
   * Paging within the chosen kind is the only arrangement where the count, the
   * pages and the rows agree.
   *
   * Deliberately NOT applied to the summary strip, which keeps describing the
   * whole book for the same reason the KPI filter does not narrow it: figures
   * that re-derive from the view offering them cannot be compared.
   * ───────────────────────────────────────────────────────────────────────────
   */
  kind: z.enum(['all', 'booking', 'standalone']).default('all'),
  /**
   * HOW the money was collected, which is a different axis from `filter`.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `filter` answers "what state is it in" — collected, outstanding, overdue.
   * This answers "how does it arrive" — a bill the owner sends and marks paid,
   * or a card charged at the time. An owner told by the advisor that ₪510 of
   * INVOICES is open needs both halves of that sentence, and until now only
   * the state half was askable: every method was mixed into one list, with no
   * way to narrow to the bills.
   *
   * Its own parameter rather than more `filter` values, because the two have to
   * COMBINE. Folding it in would make "outstanding" and "invoices" mutually
   * exclusive, and the one question behind this change is their intersection.
   *
   * `plan` is the exception that proves the rest: `filter: 'plans'` already
   * filters on `item.method`, and is unreachable from the UI because no tile or
   * control ever set it. It stays for API callers; the new control is how a
   * person reaches it.
   *
   * Like `kind`, deliberately NOT applied to the summary strip. The figures
   * must stay comparable across whatever is being looked at.
   * ───────────────────────────────────────────────────────────────────────────
   */
  method: z.enum(['any', 'invoice', 'direct', 'plan']).default('any'),
});

/** Which rows a filter keeps. Applied after grouping, so it filters ROWS not sources. */
function matchesFilter(item: MoneyItem, filter: string): boolean {
  switch (filter) {
    /*
     * ── UNPAID ASKS THE SAME QUESTION THE FIGURE ANSWERS ────────────────────
     *
     * This read the ROLLED-UP STATUS, and the Outstanding figure sums
     * `outstandingOf` — entries awaiting payment PLUS a plan's unbilled owed
     * periods. The two disagree whenever an item's entries roll up to something
     * that is neither owed nor settled, because `rollUpStatus` returns early
     * for those and never looks at the schedule underneath.
     *
     * `refunded` is the case that bites. Live account 2026-11-16, booking
     * 620f1457: a 30 USD invoice raised, paid, then refunded in full, with the
     * plan's second period still pending at 30 USD and never invoiced. The
     * figure counted that 30 — correctly, it is owed — while the row rolled up
     * to `refunded` and the list refused to show it. Outstanding read 170 and
     * the rows beneath it added to 140.
     *
     * So the filter now asks what the figure asks. This is the same correction
     * the `overdue` case below already carries, for the same reason: clicking a
     * figure must never produce a shorter list than the number promised.
     *
     * Note this deliberately does NOT change what the row's status BADGE says.
     * That row is genuinely refunded and genuinely owes money, and the badge is
     * about the entries; the money owed is what the figure and this filter are
     * about.
     */
    /*
     * ── AND NOW IT MEANS "NOT YET DUE" ──────────────────────────────────────
     *
     * It listed everything owed, late included, with Overdue as a subset.
     * QA reported the Outstanding filter "includes past due transactions as
     * well", and the page agreed with them in one place: the strip's orange
     * Outstanding cell is the NOT-YET-DUE amount, yet clicking it listed the
     * late orders too. The owner chose: Outstanding and Overdue are two
     * groups that do not overlap.
     *
     * Still asked of the money rather than a rolled-up status, for the reason
     * above, and from `itemFlow`, the same per-row figures the page sums: an
     * order shows here when part of what it owes is not yet late. An order
     * with one late bill and one still ahead shows under both.
     */
    case 'unpaid': {
      const flow = itemFlow(item);
      return outstandingOf(item) > 0 && flow.outstanding - flow.overdue > 0;
    }
    /*
     * Late, which is a subset of unpaid rather than a rival to it.
     *
     * A row is late when the processor or the overdue sweep said so, OR when a
     * plan period's own due date has passed — periods never carry that status,
     * so a plan months behind would otherwise be invisible to this filter while
     * the overdue FIGURE counted it. The two must agree or clicking the figure
     * shows an emptier list than the number promised.
     */
    case 'overdue': {
      const today = todayKey();
      // The same two rules the figure counts with, so clicking it cannot show a
      // shorter list than the number promised.
      return (
        item.entries.some(entry => isLateEntry(entry, today)) ||
        (item.plan?.periods ?? []).some(
          period =>
            period.status !== 'paid' &&
            period.status !== 'cancelled' &&
            isLatePeriod(period, today)
        )
      );
    }
    /*
     * ── COLLECTED MEANS MONEY YOU STILL HAVE ───────────────────────────────
     *
     * This asked the ROLLED-UP STATUS, and `refunded` is in that list — so an
     * order paid and then returned in full was listed under Collected, where
     * the one thing it is not is collected. Live case 2026-11-08: a cancelled
     * $50 booking, refunded in full, sitting under the Collected chip and
     * reading "Cancelled · $50.00 refunded" there.
     *
     * The status cannot answer this. `refunded` is one value covering both a
     * full return (nothing kept) and the row that merely HAS a refund on it,
     * and only the arithmetic separates them.
     *
     * `collected` is already net of refunds — the figure the summary strip and
     * every row bar use — so it is the exact question: did any of this money
     * stay? A PARTIAL refund still has some, and stays here; a full one has
     * none, and belongs under Refunded, which is now a chip of its own.
     */
    case 'paid':
      return itemFlow(item).collected > 0;
    case 'refunded':
      return item.refunded > 0;
    case 'plans':
      return item.method === 'plan';
    // Draft and cancelled had no filter at all, so those invoices could not be
    // found from this list.
    case 'draft':
      return item.status === 'draft';
    /*
     * A cancelled booking belongs here whatever became of its money.
     *
     * `item.status` is rolled up from the ENTRIES, so a job called off after
     * its payment settled reads `refunded` and was missing from this list
     * entirely — the same split that let a row print "Cancelled" while this
     * filter disagreed with it. `bookingCancelled` is read from the booking
     * itself and is the only thing that knows.
     */
    case 'cancelled':
      return item.status === 'cancelled' || item.bookingCancelled === true;
    default:
      return true;
  }
}

export async function GET(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    const user = await getUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const url = new URL(request.url);
    const parsed = QuerySchema.safeParse({
      limit: url.searchParams.get('limit') ?? undefined,
      offset: url.searchParams.get('offset') ?? undefined,
      contact_id: url.searchParams.get('contact_id') ?? undefined,
      from: url.searchParams.get('from') ?? undefined,
      to: url.searchParams.get('to') ?? undefined,
      filter: url.searchParams.get('filter') ?? undefined,
      search: url.searchParams.get('search') ?? undefined,
      // Was missing, so `sort` always fell back to its default: the dropdown
      // re-fetched and returned the same date-ordered list, with no error to
      // show anything had gone wrong.
      sort: url.searchParams.get('sort') ?? undefined,
      kind: url.searchParams.get('kind') ?? undefined,
      method: url.searchParams.get('method') ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json({ success: false, error: 'Invalid query' }, { status: 400 });
    }

    const { limit, offset, contact_id, filter, search, sort, kind, method, from, to } = parsed.data;

    /*
     * No overdue refresh here any more — the daily payment-reminders cron does
     * the stamping. This ran an UPDATE over `payment_invoices` on every load of
     * the orders page, ahead of the three reads below it.
     *
     * WHAT DOES NOT CHANGE, which is the part that matters:
     *
     * `moneyStatus` maps a stored 'overdue' to 'overdue' and everything else —
     * 'sent' included — to 'awaiting_payment'. Both are in the `unpaid` filter
     * and both are in `OUTSTANDING_STATUSES`, so a late invoice appears in the
     * same filtered lists and the same outstanding totals either way. No row
     * appears or disappears from this endpoint because of this removal.
     *
     * What changes is the LABEL, for at most a day: a newly late invoice reads
     * "awaiting payment" until the cron stamps it, and sorts and exports under
     * that word. The filter that finds it is unaffected.
     */

    // Both sides plus the bookings that head the rows. Scoped by the session's
    // user on every one — that is the only tenant boundary in this system.
    const invoiceQuery = supabaseServer
      .from('payment_invoices')
      // Everything a row needs to say who, what and by when. The previous
      // select carried ids only, so the list could not name a client or a
      // service even though both were sitting in the row.
      // `refunded_at` joins `refunded_amount`: the figure without the day it
      // went back left a refunded row unable to say when, so it read as a
      // payment with a contradicting status word beside it.
      .select('id, invoice_number, amount, currency, status, due_date, paid_at, created_at, contact_id, booking_id, refunded_amount, refund_status, refunded_at, sent_at, client_name, client_email, line_items, stripe_invoice_id, stripe_hosted_invoice_url')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(GROUPING_CAP);

    const transactionQuery = supabaseServer
      .from('payment_transactions')
      // The contact join the transactions list already uses, plus the fields a
      // support conversation needs: how it was paid, and its Stripe reference.
      // `metadata` carries which plan period a payment is — the flag the drawer
      // reads to label it a payment plan rather than a service, and the numbers
      // the browser phrases in the reader's language. Left out of this list, a
      // plan payment arrived indistinguishable from an ad-hoc one: labelled
      // "שירות", and titled with the English sentence the webhook stored.
      .select('id, amount, currency, status, description, metadata, invoice_id, booking_id, service_id, contact_id, paid_at, created_at, refunded_amount, refund_status, payment_method, refunded_at, refund_reason, processor_type, stripe_payment_intent_id, stripe_charge_id, contact:crm_contacts(first_name, last_name, email)')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(GROUPING_CAP);

    const bookingQuery = supabaseServer
      .from('scheduling_bookings')
      /*
       * The client comes from `crm_contacts`, NOT from the booking row.
       *
       * `scheduling_bookings.client_first_name` and its siblings were dropped by
       * `20260810_remove_client_fields_and_total_amount.sql`, which in the same
       * breath made `contact_id` NOT NULL — so every booking has a contact and
       * the join always resolves. Selecting the dropped columns does not degrade
       * gracefully: PostgREST rejects the whole statement with 42703 and the
       * orders list 500s.
       *
       * Same join the transactions query above uses.
       */
      /*
       * `parent_booking_id` rides along so a package can be ONE order.
       *
       * A package or accepted quote writes a head booking plus one child per
       * session, and the payment plan bills a session at a time. Without this
       * column the grouping has no way to know the six sessions of a 450 quote
       * are one thing, and renders six rows of 74.99 each labelled
       * "payment plan · 1 payment".
       */
      /*
       * `status` because the money alone cannot say a job was called off.
       *
       * A cancelled booking whose invoice was VOIDED shows as cancelled (the
       * voided money lands in `flow.cancelled`). A cancelled booking whose
       * payment was REFUNDED shows as refunded, because that is what happened
       * to the money — and the cancellation then appears nowhere at all. Same
       * business event, two different words, decided by whether money had
       * already moved. Live case 2026-11-08: booking 0d2ba38f, cancelled, $89
       * paid then returned, reading only "Refunded".
       */
      /* `cancelled_by` so the card can say who called a job off. */
      .select('id, status, start_time, created_at, contact_id, parent_booking_id, cancelled_by, contact:crm_contacts(first_name, last_name), service:scheduling_services(service_name)')
      .eq('user_id', user.id)
      .order('start_time', { ascending: false })
      .limit(GROUPING_CAP);

    const [invoices, transactions, bookings, preferences] = await Promise.all([
      contact_id ? invoiceQuery.eq('contact_id', contact_id) : invoiceQuery,
      contact_id ? transactionQuery.eq('contact_id', contact_id) : transactionQuery,
      contact_id ? bookingQuery.eq('contact_id', contact_id) : bookingQuery,
      /*
       * The clock, read ALONGSIDE the data rather than before it.
       *
       * It is only needed to turn "october" into a span, which happens after
       * all of this is in hand — so a sequential read here added a round trip
       * to every load of the page, including the ones with nothing typed in the
       * search at all.
       */
      supabaseServer.from('user_preferences').select('timezone').eq('user_id', user.id).maybeSingle(),
    ]);

    if (invoices.error || transactions.error || bookings.error) {
      throw invoices.error ?? transactions.error ?? bookings.error;
    }

    /*
     * THE BOOKINGS COUNT TOO, and they were the one input left out.
     *
     * All three queries carry the same cap, but only two were checked. The
     * bookings are not merely the row headings: `bookingIds` below is built
     * from them and gates the ENTIRE installment read (`.in('booking_id',
     * bookingIds)`), so a capped booking list silently drops every plan period
     * on the bookings that fell off — out of the schedule rows AND out of the
     * Outstanding total, with nothing saying the page is partial.
     *
     * Which is exactly what the warning below calls a wrong money report.
     * Latent today (the busiest account holds 63 bookings against a cap of
     * 2000) and free to close.
     */
    const truncated =
      (invoices.data?.length ?? 0) >= GROUPING_CAP ||
      (transactions.data?.length ?? 0) >= GROUPING_CAP ||
      (bookings.data?.length ?? 0) >= GROUPING_CAP;

    if (truncated) {
      // Said out loud rather than left to be inferred from a short list. A
      // silently truncated money report is a wrong money report.
      requestLogger.warn({ userId: user.id }, 'Money list hit the grouping cap; totals are partial');
    }

    // The projected periods of any payment plan, so a plan row can show
    // "2 of 3" and expand into its schedule. `plansByBookingId` was never
    // passed before, which meant `item.plan` was always undefined, `method` was
    // never 'plan', and the plans filter could only ever return nothing.
    const plansByBookingId: Record<string, MoneyPlan> = {};
    const bookingIds = (bookings.data ?? []).map(b => b.id);
    /* The periods read below, kept for `lendPlanChargesTheirBooking`: a plan
       charge recorded before its plan was linked still groups under its order. */
    let periodChargeLinks: PlanPeriodChargeLink[] = [];

    /*
     * What came back, per invoice, from the invoices ALREADY READ above.
     *
     * A refund is derived onto the invoice a period raised, never onto the
     * installment row, so the schedule cannot show it without this join. No
     * extra query: `refunded_amount` is already in the invoice select, because
     * the list rows need it too.
     */
    const refundByInvoice = new Map<string, number>();
    /*
     * ─────────────────────────────────────────────────────────────────────────
     * AND WHAT THE OWNER CALLS THAT INVOICE.
     *
     * A plan bills either by charging a stored card or by raising an invoice
     * per period. The second kind leaves one piece of money wearing two names:
     * "Payment 2" in this order's schedule, and `INV-00032` in the invoice
     * list, in the client's email and on the Stripe page. Nothing on screen
     * said they were the same thing, so an owner told "$80 of plan payments is
     * due" could find neither half.
     *
     * The same join as the refund above and for the same reason — the period
     * row cannot say it without this — off invoices already read, so no extra
     * query.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const invoiceNumberById = new Map<string, string>();
    for (const invoice of invoices.data ?? []) {
      const amount = Number(invoice.refunded_amount ?? 0);
      if (amount > 0) refundByInvoice.set(String(invoice.id), amount);
      if (invoice.invoice_number) {
        invoiceNumberById.set(String(invoice.id), String(invoice.invoice_number));
      }
    }

    /*
     * And what came back per CHARGE, for the periods that raised no invoice.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * The note above is right that a refund is derived onto the invoice a
     * period raised — for a plan BILLED BY INVOICE. A plan charged to a card
     * raises none: Stripe charges the subscription and the refund lands on the
     * `payment_transactions` row, so `invoice_id` on the period is null and the
     * invoice map can never answer for it.
     *
     * Measured 2026-10-26: booking f8df6318, period 1 of 2, $30 charged and
     * returned in full as two refunds of $10 and $20. The drawer's own detail
     * panel read "Refunded · $30.00" off the transaction, while the schedule
     * above it showed "1/2 paid" with period 1 on a green dot — the two halves
     * of one screen disagreeing about the same money.
     *
     * No extra query: `refunded_amount` is already in the transaction select,
     * because the list rows need it too — the same reasoning as the invoice map.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const refundByTransaction = new Map<string, number>();
    for (const transaction of transactions.data ?? []) {
      const amount = Number(transaction.refunded_amount ?? 0);
      if (amount > 0) refundByTransaction.set(String(transaction.id), amount);
    }

    /*
     * ── THE BUSINESS'S OWN REMINDER SCHEDULE, FOR THE ORDER TIMELINE ────────
     *
     * The expanded card names the days a client is reminded and the day the
     * collection agent takes over. Both come from what this business has
     * STORED (`business_profiles`), with the sender's own fallback for an
     * empty list. Who chases on which day is
     * `invoiceChaseOrder` (chaser through the last milestone; the agent from
     * max(last milestone, 7) through ITS stop day, only with the chaser on,
     * and no window at all when it would start on or after its stop day): the
     * one definition the card, the sender and this timeline share.
     *
     * Started here and awaited below, so it costs no round trip of its own.
     * A failed read sends `reminders: null` and the card leaves those steps
     * out rather than inventing dates.
     *
     * SKIPPED for one contact (`contact_id`): that caller is the CRM drawer
     * (`fetchContactMoney`), which never draws the timeline.
     */
    const remindersRead: Promise<StoryReminders | null> = (async () => {
      if (contact_id) return null;
      try {
        const [schedule, coverage] = await Promise.all([
          businessProfileRepository.getReminderSchedule(user.id),
          agentCoverage(user.id),
        ]);
        if (schedule.error || !schedule.data) return null;
        const chaseOn = schedule.data.chaseOn;
        return {
          daysBefore: schedule.data.daysBefore?.length ? schedule.data.daysBefore : DEFAULT_DAYS_BEFORE_DUE,
          overdueDays: overdueMilestones(schedule.data.overdueDays),
          chaseOn,
          windows: invoiceChaseOrder({
            milestones: schedule.data.overdueDays,
            chaserOn: chaseOn,
            agentThroughDay: coverage.get('invoice_unpaid') ?? null,
          }),
        };
      } catch (err) {
        requestLogger.warn({ err }, 'Could not read the reminder schedule for the order timeline');
        return null;
      }
    })();

    /*
     * WHICH ORDERS CAME FROM A QUOTE, for the timeline's "Quote accepted" step.
     *
     * One read through the repository, owner-scoped, over the bookings that
     * can head an order (no parent), started now so it runs beside the reads
     * below. Matched after grouping on the item's own booking id. Skipped for
     * one contact, like the reminders above. A failed read only loses the step.
     */
    const headBookingIds = (bookings.data ?? [])
      .filter(b => !b.parent_booking_id)
      .map(b => b.id as string);
    const quotesRead =
      contact_id || headBookingIds.length === 0
        ? Promise.resolve(null)
        : proposalRepository.findAcceptedQuoteDates(user.id, headBookingIds).catch(err => {
            requestLogger.warn({ err }, 'Could not read the quotes behind orders');
            return null;
          });

    if (bookingIds.length > 0) {
      const { data: installments, error: installmentError } = await supabaseServer
        .from('payment_plan_installments')
        // `currency` rides along so the totals card can keep an installment in
        // its own bucket: a plan need not bill in the currency of the booking
        // its row is grouped under.
        // `created_at` rides along so a period can be placed in a window by
        // when it was AGREED. Its due date points forward and cannot answer a
        // period that ends today — see `MoneyEntry.raisedAt`.
        // `meeting_id` so a period paid after a meeting can name that meeting.
        // `cancelled_at` so a called-off period sits at its own time on the card.
        .select('id, payment_plan_id, booking_id, installment_number, amount, currency, due_date, status, paid_at, transaction_id, trigger, invoice_id, created_at, meeting_id, cancelled_at')
        .eq('user_id', user.id)
        .in('booking_id', bookingIds)
        .order('installment_number');

      if (installmentError) {
        // Said out loud. Discarded, this made every payment plan vanish from the
        // list and the `plans` filter return nothing — indistinguishable from a
        // business that has no plans.
        requestLogger.warn({ err: installmentError }, 'Could not read payment plan installments');
      }

      periodChargeLinks = (installments ?? []).map(row => ({
        booking_id: row.booking_id ?? null,
        transaction_id: row.transaction_id ?? null,
      }));

      for (const row of installments ?? []) {
        if (!row.booking_id) continue;
        const plan = (plansByBookingId[row.booking_id] ??= {
          id: row.payment_plan_id ?? row.booking_id,
          installmentCount: 0,
          periodsPaid: 0,
          status: 'active',
          periods: [],
        });

        plan.periods.push({
          id: row.id,
          installmentNumber: row.installment_number,
          amount: Number(row.amount),
          currency: row.currency,
          dueDate: row.due_date,
          status: row.status,
          paidAt: row.paid_at,
          transactionId: row.transaction_id,
          /*
           * How this period becomes billable, and whether it has been.
           * `unpaidPeriods` needs both to tell a debt from an agreement: a
           * milestone nobody has billed is money agreed, not money owed.
           */
          trigger: row.trigger,
          invoiceId: row.invoice_id,
          /* The name the owner and the client both use for this money. See
             `invoiceNumberById`. Null for a card-billed period, which raises
             no invoice and so has no second name to reconcile. */
          invoiceNumber:
            typeof row.invoice_id === 'string'
              ? invoiceNumberById.get(row.invoice_id) ?? null
              : null,
          createdAt: row.created_at ?? null,
          cancelledAt: (row as { cancelled_at?: string | null }).cancelled_at ?? null,
          /* So the schedule can say WHICH period a refund came off, which a
             single total on the row above can never answer.

             The invoice FIRST, because an invoiced period's refund is derived
             onto it; then the charge, for a card-billed period that has no
             invoice at all. Reading only the first left every plan charged to
             a card showing its periods as plainly paid. */
          refundedAmount:
            (typeof row.invoice_id === 'string'
              ? refundByInvoice.get(row.invoice_id) ?? null
              : null) ??
            (typeof row.transaction_id === 'string'
              ? refundByTransaction.get(row.transaction_id) ?? null
              : null),
        });
        plan.installmentCount = plan.periods.length;
        // Counted from the periods themselves rather than a stored figure, so
        // the "2 of 3" on screen cannot disagree with the rows beneath it.
        plan.periodsPaid = plan.periods.filter(p => p.status === 'paid').length;
      }

      /*
       * THE MEETINGS A PERIOD IS PAID AFTER.
       *
       * A per-meeting plan has no due date: a period falls due once its
       * meeting is held. The card needs when that meeting is and whether the
       * owner has marked it, so one extra read, through the repository and
       * scoped by owner, for exactly the meetings the periods name.
       */
      const meetingIdOf = new Map<string, string>();
      for (const row of installments ?? []) {
        const meetingId = (row as { meeting_id?: string | null }).meeting_id;
        if (meetingId) meetingIdOf.set(String(row.id), meetingId);
      }
      if (meetingIdOf.size > 0) {
        const meetings = await schedulingBookingRepository.findMeetingsByIds(user.id, [...meetingIdOf.values()]);
        if (meetings.error) {
          requestLogger.warn({ err: meetings.error }, 'Could not read the meetings behind plan periods');
        }
        const meetingById = new Map((meetings.data ?? []).map(m => [m.id, m]));
        for (const plan of Object.values(plansByBookingId)) {
          for (const period of plan.periods) {
            const meeting = meetingById.get(meetingIdOf.get(period.id) ?? '');
            if (!meeting) continue;
            period.meeting = {
              id: meeting.id,
              startTime: meeting.start_time,
              status: meeting.meeting_status,
              number: meeting.session_number,
            };
          }
        }
      }
    }

    /*
     * The plans themselves, so a stopped plan does not read as running.
     *
     * `plansByBookingId` is built from the projected INSTALLMENTS, which carry
     * no plan status — so every plan was labelled `active`, cancelled ones
     * included, and there was no handle to stop one from this screen because the
     * subscription's own id never reached the client.
     */
    if (bookingIds.length > 0) {
      const { data: subscriptions } = await supabaseServer
        .from('payment_plan_subscriptions')
        .select('id, booking_id, status')
        .eq('user_id', user.id)
        .in('booking_id', bookingIds);

      for (const subscription of subscriptions ?? []) {
        const plan = subscription.booking_id
          ? plansByBookingId[subscription.booking_id]
          : undefined;
        if (!plan) continue;

        plan.subscriptionId = subscription.id;
        plan.status = subscription.status ?? plan.status;
      }
    }

    const allItems = buildMoneyItems({
      plansByBookingId,
      invoices: invoices.data ?? [],
      // PostgREST returns a to-one join as an object, but the generated types
      // say array. Normalised here so the shape the grouping sees is the shape
      // it declares.
      //
      // Then a plan charge with no booking takes the booking of the period that
      // names it, so it groups under its order instead of standing alone. Both
      // lists are this owner's (scoped by `user_id` above). Counted once: the
      // paid period itself is never counted as money. See `planChargeBooking`.
      transactions: lendPlanChargesTheirBooking(
        (transactions.data ?? []).map(t => ({
          ...t,
          contact: Array.isArray(t.contact) ? t.contact[0] ?? null : t.contact ?? null,
        })),
        periodChargeLinks
      ),
      bookings: (bookings.data ?? []).map(booking => {
        const service = booking.service as { service_name?: string } | null;
        return {
          id: booking.id,
          /* The job's own lifecycle, which is a different axis from its
             money: a cancelled booking can still hold a settled payment. */
          status: booking.status ?? null,
          title: service?.service_name ?? 'Booking',
          // Products carry no time slot, so they fall back to their order date.
          startTime: booking.start_time ?? booking.created_at ?? null,
          /* The appointment itself, no fallback, and who called it off. */
          meetingAt: booking.start_time ?? null,
          createdAt: booking.created_at ?? null,
          cancelledBy: (booking as { cancelled_by?: string | null }).cancelled_by ?? null,
          contactId: booking.contact_id,
          // The package this session belongs to, so `buildMoneyItems` can fold
          // the sessions and their plan into the one order that was sold.
          parentId: booking.parent_booking_id ?? null,
          // PostgREST returns a to-one join as an object; normalised the same
          // way the transactions mapping above does. Null rather than an empty
          // string when nothing is there, so the fallback chain continues.
          clientName: (() => {
            const c = Array.isArray(booking.contact) ? booking.contact[0] ?? null : booking.contact ?? null;
            return [c?.first_name, c?.last_name].filter(Boolean).join(' ').trim() || null;
          })(),
        };
      }),
    });

    /* The quote read started above: an order heads at a package
       (`package_booking_id`) or the job a quote was written for (`booking_id`). */
    const quotes = await quotesRead;
    if (quotes?.error) {
      requestLogger.warn({ err: quotes.error }, 'Could not read the quotes behind orders');
    }
    for (const item of allItems) {
      if (item.bookingId && quotes?.data?.has(item.bookingId)) {
        item.quote = { acceptedAt: quotes.data.get(item.bookingId) ?? null };
      }
    }

    /*
     * THE SEARCH, READ AS TERMS.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * `>500` and `october` are questions about numbers and dates, and the old
     * search could answer neither: it joined every field into one string and
     * asked whether the typed text was a substring of it. "800" matched ₪1,800
     * and invoice 0800, and no date was in the string at all, so the question a
     * money list is asked most often — what came in last month — had no answer.
     *
     * `parseMoneySearch` is the SAME call the search field uses to draw its
     * chips, so a chip on screen and the rows beneath it cannot disagree about
     * what is being filtered.
     *
     * Periods are calendar spans on the BUSINESS's clock, not the server's. A
     * row at 22:00 on 31 October in Jerusalem is 20:00 UTC the same day, but one
     * at 01:00 on 1 November is 23:00 on the 31st in UTC — so a UTC comparison
     * puts it in October for a business that has already turned the page.
     * ─────────────────────────────────────────────────────────────────────────
     */
    /*
     * A failed clock read is NOT fatal: `resolveBusinessTimezone` falls back to
     * UTC, which can move a period boundary by hours but still answers. Failing
     * the whole money list because a preferences row would not load would be
     * the wrong trade.
     */
    const { timezone } = resolveBusinessTimezone({
      preferencesTimezone: preferences.data?.timezone,
    });
    const terms = parseMoneySearch(search ?? '', businessDayFor(new Date(), timezone).date);

    /** An instant as the business writes the date, 'YYYY-MM-DD'. */
    const businessDate = (iso: string | null | undefined): string | null => {
      if (!iso) return null;
      const at = new Date(iso);
      if (Number.isNaN(at.getTime())) return null;
      // 'en-CA' renders ISO order, which is what makes a string compare work.
      return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(at);
    };

    /*
     * SEARCH FIRST, FILTER SECOND — and they are kept apart on purpose.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * These used to be one chain, so `totals` described whatever the KPI filter
     * had left. The summary strip reads those totals, and every cell in it is a
     * filter — so clicking "Collected" sent back a response in which outstanding,
     * overdue, cancelled and refunded were all 0, and the strip rewrote itself to
     * four zeroes and one figure. Each click reset the very numbers being
     * compared, which is the opposite of what a summary is for.
     *
     * So the strip gets the whole book and the list gets the filtered slice:
     *
     *   `searched`  — the search applied, the KPI filter NOT. The summary.
     *   `filtered`  — both applied. The rows, the count, the pages.
     *
     * The search stays in both because narrowing to one client should narrow
     * their figures too; it is the reader asking a different question, not the
     * strip filtering itself.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const searched = allItems.filter(item => {
      if (terms.length === 0) return true;
      // Client name, email, invoice number and amount — what the old lists
      // matched. Searching only the title meant an invoice could not be found
      // by the person it was sent to.
      /*
       * ── THE FIGURES INSIDE THE ORDER, NOT JUST ITS TOTAL ──────────────────
       *
       * This carried `String(item.amount)` — the order's FACE VALUE — and the
       * entries' text, and nothing else numeric. So every amount a reader can
       * actually see on the expanded row was unsearchable: a package of seven
       * stages at ~110 each has an order amount of 770.08, and "110" appears
       * nowhere in "770.08".
       *
       * Reported 2026-11-08: searching 110 found nothing, on booking 6a1b47f5
       * whose own row prints "$110.02 · Paid".
       *
       * A bare number stays TEXT by design — see `moneySearchTerms`, "28 is an
       * invoice number far more often than it is ₪28" — so it is matched as a
       * substring here, which is exactly what makes a partial figure like 110
       * work once the figure is present at all.
       *
       * Periods as well as entries: an unbilled stage has no entry to carry
       * its amount, and it is still a figure on the row.
       */
      const haystack = [
        item.title,
        item.contactName,
        String(item.amount),
        ...item.entries.flatMap(e => [
          e.invoiceNumber,
          e.contactName,
          e.contactEmail,
          e.description,
          String(e.amount),
        ]),
        ...(item.plan?.periods ?? []).map(period => String(period.amount)),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return matchesTerms(terms, {
        amount: item.amount,
        day: businessDate(item.date),
        haystack,
      });
    });

    /*
     * Kind and filter together, because both narrow the LIST. `total` below is
     * this set's size, so the pager offers exactly the pages the chosen view
     * actually has — which is the bug this fixes. A caller that sends no `kind`
     * (the CRM drawer via `fetchContactMoney`) defaults to 'all' and sees the
     * mixed list it always did.
     */
    /*
     * A MIXED ROW BELONGS TO BOTH, which is why this is not a plain equality.
     *
     * A booking can hold a card-paid session AND an invoiced programme, and
     * `moneyItems` marks that row `mixed` rather than picking a side. A strict
     * `item.method === method` would then hide it from Invoices and from Direct
     * alike — findable only under "any", which is the mirror image of the bug
     * these two lists were merged to fix: instead of a row appearing twice, it
     * appears nowhere.
     *
     * It genuinely contains money of each kind, so it answers to each.
     */
    const matchesMethod = (item: MoneyItem) =>
      method === 'any' || item.method === method || item.method === 'mixed';

    /*
     * Everything the filter keeps, BEFORE the kind is chosen.
     *
     * Split out so the two kinds can be counted without being fetched. A
     * surface that shows both as entry points — "Orders 73", "Invoices without
     * an order 4" — needs each count while loading only ONE of the two lists,
     * and the alternative is a second round trip per kind on every page change
     * to learn a number already sitting in memory here.
     */
    const beforeKind = searched.filter(
      item => matchesFilter(item, filter) && matchesMethod(item)
    );

    /** How many rows each kind holds under the current filter, search and method. */
    const kindCounts = {
      booking: beforeKind.filter(item => item.kind === 'booking').length,
      standalone: beforeKind.filter(item => item.kind === 'standalone').length,
    };

    const filtered = beforeKind.filter(item => kind === 'all' || item.kind === kind);

    /**
     * Order, applied before the page window.
     *
     * Sorting the twenty rows already fetched would reorder the page rather than
     * the list — "largest first" would show the largest of an arbitrary twenty.
     *
     * `status` orders by how much it wants attention rather than alphabetically:
     * a list sorted by status exists to bring problems to the top, and
     * "cancelled" before "overdue" is the wrong end.
     */
    const STATUS_URGENCY = ['failed', 'overdue', 'awaiting_payment', 'partially_refunded', 'refunded', 'paid', 'draft', 'cancelled'];

    const sorted = [...filtered].sort((a, b) => {
      switch (sort) {
        case 'amount':
          return b.amount - a.amount;
        case 'client':
          return (a.contactName ?? '\uffff').localeCompare(b.contactName ?? '\uffff');
        case 'status':
          return STATUS_URGENCY.indexOf(a.status) - STATUS_URGENCY.indexOf(b.status);
        default:
          return (b.date ?? '').localeCompare(a.date ?? '');
      }
    });

    /*
     * Totals come from `searched`, NOT from `sorted`.
     *
     * Two reasons, and they are different. Not the page, because a total that
     * counted only the visible rows would change as the reader paged. Not the
     * filtered set either, because the strip these feed IS the filter — figures
     * that re-derive from the filter they offer cannot be compared against each
     * other, which is the one thing a summary exists for.
     *
     * Unaffected by this: a caller that sends no `filter` (the CRM drawer via
     * `fetchContactMoney`) defaults to 'all', where `searched` and `filtered`
     * are the same set.
     */
    const totals = totalMoney(searched);

    /*
     * WHAT HAPPENED IN THE WINDOW, beside what is true now.
     *
     * ─────────────────────────────────────────────────────────────────────────
     * `totals` above is a STATE: what is owed, what is late, as of today. A
     * period cannot narrow it without lying — money owed to you does not stop
     * being owed because the reader picked October.
     *
     * These are EVENTS: money that arrived, was given back, or was written off,
     * each on a date. Those do belong to a window, and they are the figures the
     * reports page has always shown — so asking for the same window here is
     * what finally lets the two screens agree.
     *
     * Matched on the ENTRY, not the item. An item's `date` is a fallback chain
     * (`paid_at ?? due_date ?? created_at`, and a booking's own start time),
     * which means it answers a different question per row; `dateKind` on each
     * entry says exactly which date it carries, which is the whole reason that
     * field exists.
     * ─────────────────────────────────────────────────────────────────────────
     */
    const periodTotals = (() => {
      if (!from && !to) return null;

      const inWindow = (iso: string | null | undefined) => {
        if (!iso) return false;
        const day = iso.slice(0, 10);
        if (from && day < from) return false;
        if (to && day >= to) return false;
        return true;
      };

      /*
       * THE WINDOW IS APPLIED TO THE ROWS, AND `totalMoney` DOES THE REST.
       *
       * ───────────────────────────────────────────────────────────────────────
       * This used to add up the figures by hand here. Two things were wrong
       * with that, and both are the kind that look right on one account:
       *
       *   IT SUMMED ACROSS CURRENCIES. Every amount went into one number, which
       *   the page then printed under the primary currency's symbol — so one
       *   dollar payment would have inflated a shekel figure. The platform's
       *   rule is that money is never summed across currencies, and the
       *   all-time figures beside it obey it because they come from
       *   `totalMoney`, which buckets by currency.
       *
       *   IT WAS A SECOND IMPLEMENTATION of what collected, owed and written
       *   off mean. `totalMoney` knows that late money is a SUBSET of owed, that
       *   a plan's unbilled periods are owed though they are not entries, and
       *   that a stopped plan's remaining phases are written off.
       *
       * ───────────────────────────────────────────────────────────────────────
       * AND IT IS APPLIED TWICE, BECAUSE A DEBT AND AN EVENT CARRY DIFFERENT
       * DATES.
       *
       * An EVENT happened: money arrived, went back, was written off. Its date
       * is behind us, and `entry.date` is it.
       *
       * A DEBT has not happened. Its only date points FORWARD — the day it
       * falls due — so asking a window that ends today whether a debt is inside
       * it can only ever answer no. Measured on one account, that made "not due
       * yet" read ₪0 under every period but all-time while ₪500 was genuinely
       * outstanding, and it dropped the OLDEST overdue money from a short
       * window, which is the debt most worth chasing.
       *
       * So debts are placed by when they were RAISED — the day the bill was
       * written or the schedule agreed — and whether they are late is still
       * judged against today, by `totalMoney` itself. The period chooses WHICH
       * money you are looking at; it never changes what is true about it now.
       * ───────────────────────────────────────────────────────────────────────
       */
      const windowBy = (
        entryDate: (entry: MoneyItem['entries'][number]) => string | null | undefined,
        periodDate: (period: MoneyPlan['periods'][number]) => string | null | undefined
      ) =>
        searched.map(item => ({
          ...item,
          entries: item.entries.filter(entry => inWindow(entryDate(entry))),
          ...(item.plan
            ? {
                plan: {
                  ...item.plan,
                  periods: item.plan.periods.filter(period => inWindow(periodDate(period))),
                },
              }
            : {}),
        }));

      /** What happened in the window. */
      const events = totalMoney(windowBy(e => e.date, p => p.paidAt));
      /** What was billed in the window, judged as it stands today. */
      const debts = totalMoney(
        windowBy(
          e => e.raisedAt ?? e.date,
          /* The day the schedule was agreed; its own date if an older plan
             carries none, which at least keeps it in one window rather than
             dropping it out of every one. */
          p => p.createdAt ?? p.dueDate
        )
      );

      /* Each figure from the pass that owns it, per currency as well as in
         total, so the buckets cannot disagree with the headline. */
      const byCurrency: typeof events.byCurrency = {};
      for (const code of new Set([
        ...Object.keys(events.byCurrency),
        ...Object.keys(debts.byCurrency),
      ])) {
        byCurrency[code] = {
          collected: events.byCurrency[code]?.collected ?? 0,
          refunded: events.byCurrency[code]?.refunded ?? 0,
          cancelled: events.byCurrency[code]?.cancelled ?? 0,
          outstanding: debts.byCurrency[code]?.outstanding ?? 0,
          overdue: debts.byCurrency[code]?.overdue ?? 0,
        };
      }

      return {
        collected: events.collected,
        refunded: events.refunded,
        cancelled: events.cancelled,
        outstanding: debts.outstanding,
        overdue: debts.overdue,
        byCurrency,
      };
    })();

    return NextResponse.json({
      success: true,
      data: {
        items: sorted.slice(offset, offset + limit),
        /** Rows matching BOTH search and filter, within the chosen kind — what paginates. */
        total: filtered.length,
        /**
         * How many rows each kind holds, before the kind was chosen.
         *
         * So a surface offering both as entry points can state each count
         * while loading only one of the lists. Unaffected by `kind`,
         * `limit` and `offset` by definition — it is what those would have
         * matched.
         */
        kindCounts,
        totals,
        /**
         * The window's EVENTS, or null when none was asked for.
         *
         * Separate from `totals` on purpose — see the note where it is built.
         * One is what happened in a period, the other is what is true now, and
         * a page that printed them as one list of five would be back where the
         * orders strip started.
         */
        periodTotals,
        /** Rows behind `totals`, so the strip can count what it is summing. */
        summaryCount: searched.length,
        /**
         * The business's reminder schedule and whether its collection agent is
         * live, for the order card's timeline. Null when it could not be read.
         */
        reminders: await remindersRead,
        truncated,
      },
    });
  } catch (error) {
    requestLogger.error({ err: error }, 'Failed to build the money list');
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
