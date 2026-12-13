/**
 * The gaps themselves.
 *
 * Each one answers the same question about a different thing: what entered a
 * state and did not advance, and whose move is it now. See `./types` for why
 * that shape is declared once rather than rewritten per surface.
 *
 * Every query here is scoped to the owner and every one of them swallows its
 * own failure — a gap that cannot be read must cost the dashboard one row, not
 * the whole card.
 *
 * @module lib/business-os/gaps/definitions
 */

import { OPEN_REFUND_REQUEST_STATUSES } from '@/lib/repositories/RefundRequestRepository';
import { supabaseServer } from '@/lib/supabaseServer';
import { isMissingColumnError } from '@/lib/repositories/supabaseErrorCodes';
import { appointmentDetailsBetween } from '@/lib/scheduling/appointmentFacts';
/* Which MEETING a chase is about: one rule for every meeting gap and sender
   (ClickUp 1gaepaw0wjg). See the module note. */
import {
  answersThroughBooking,
  heldSlots,
  isSeries,
  liveMeetings,
  meetingsToJudge,
  nextUpcomingSlot,
  pastUnansweredSlots,
  readMeetingsForBookings,
  readUnansweredMeetingsBetween,
  upcomingUnansweredSlots,
  type BookingMeetings,
  type MeetingFact,
} from '@/lib/scheduling/meetingFacts';
import { createLogger } from '@/lib/logger';
import { agentRepository } from '@/lib/repositories/AgentRepository';
/* Learning Loop Phase A slice 7: held sends are read through their one store. */
import { clientSendDecisionRepository } from '@/lib/repositories/ClientSendDecisionRepository';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
/* The business's own calendar date for `invoice_unpaid`'s "past due" test. */
import { userPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';
import {
  businessDateKey,
  businessInstant,
  FALLBACK_TIMEZONE,
  shiftBusinessDateKey,
} from '@/lib/scheduling/businessTime';
/* The gate's client spacing, read for the dates the card names. */
import { nextAllowedInvoiceEmailDay } from '@/lib/payments/reminderSchedule';
import { CADENCE_CRON } from '@/lib/business-os/automations/types';
/* Where the chaser's window ends and the agent's begins: one rule, shared with
   the agent's own send (owner decision 2026-12-09). */
import {
  AGENT_STATEMENT_CADENCE_DAYS,
  agentStatementStartsAfter,
  isAgentStatement,
} from '@/lib/business-os/jobs/agentStatements';
import { heldItemFrom } from '@/lib/business-os/held/heldItem';
import type { GapDefinition, GapItem } from './types';
import { refundOutcomeReadRepository } from '@/lib/repositories/RefundOutcomeReadRepository';
import { REFUND_ATTENTION_WINDOW_DAYS, refundsNeedingOwner } from './refundNotCompleted';
import { paymentPlanSubscriptionRepository } from '@/lib/repositories/PaymentPlanSubscriptionRepository';
import { PLAN_ENDED_UNCLEAR } from '@/lib/payments/planEndedAtStripe';
import { CLIENT_CANCELLED_PREFIX } from '@/lib/services/bookingCancellationReason';
import { PLAN_STOPPED_STATUSES } from '@/lib/payments/planStatus';
/* The milestone rule. Its own module so the gaps layer does not pull the email
   stack in to ask one arithmetic question — see the note there. */
import {
  chaserWillSendAgain,
  nextChaseMilestone,
  overdueMilestones,
} from '@/lib/payments/overdueMilestones';
import { coveredByAgent } from './coverage';
import {
  ENQUIRY_CONTACT_FILTER,
  EMAIL_ENQUIRY_VIA,
  enquiryJobFor,
} from '@/lib/business-os/leads/emailEnquiry';
/* What answers an enquiry and what closes one: one definition shared with the
   age-out and the `sales_stalled` detector (OD-9, OD-10, OD-11). */
import {
  ENQUIRY_ANSWER_ACTIVITIES,
  ENQUIRY_CLOSED_STAGE_TYPES,
  ENQUIRY_WINDOW_DAYS,
  answeredEnquiryIds,
  enquiryClosedByStage,
} from '@/lib/business-os/leads/enquiryAnswered';
/* Pass 2: the facts a card states about a row that already exists. Separate so
   no read there can add or remove a row. See the module note. */
import {
  addBookingInvoice,
  addBookingPaid,
  addClientMoney,
  addClientRecord,
  addOpenMoney,
  addPlanShape,
  addQuoteTrail,
  bookingRows,
  quietly,
} from './itemEnrichment';

const logger = createLogger({ service: 'BusinessGaps' });

/* How the enquiry routes stamp somebody who filled a form: `FORM_SOURCES`,
   now `ENQUIRY_FORM_SOURCES` in `lib/business-os/leads/emailEnquiry.ts`, one
   list so this gap and the email-enquiry rule cannot drift (Phase A 5a-X). */
/** And somebody who asked what something costs. */
const QUOTE_SOURCE = 'quote_request';

/**
 * Every way the owner can have answered an enquiry. Exported for the age-out (one list).
 *
 * The list itself lives in `leads/enquiryAnswered.ts` (OD-9, 2026-12-10): an
 * email, a call, a meeting or a quote, never an arrival row. It was only the
 * two booking-link types, so a phone call left the enquiry on the card.
 */
export const ANSWERED_ACTIVITIES = ENQUIRY_ANSWER_ACTIVITIES;

/**
 * How long an unanswered enquiry stays on the card. Exported, because the
 * enquiry that ages out of this window is RECORDED (A1-R11, SA ruling on
 * S7-D10): the cron's age-out reads this same number, and since OD-11 the
 * `sales_stalled` detector stops counting at the same age.
 */
export const ENQUIRY_UNANSWERED_DAYS = ENQUIRY_WINDOW_DAYS;

/**
 * How far back the cancelled-booking scan reads. See the note at its use: this
 * gap discards rows AFTER the query, so a narrow window can hide a real debt.
 */
const CANCELLED_SCAN_LIMIT = 200;

/**
 * How many whole days past its due date an invoice is.
 *
 * `NaN` when there is no readable due date — which every caller must treat as
 * "cannot place this in time", never as zero. An invoice with no due date is
 * not a debt anybody is late on, and `invoice_no_due_date` is the card that
 * asks the owner to supply one.
 *
 * Whole days, because that is how the milestone chaser counts and how the
 * agent's stop rule is written; a part-day difference between the two would
 * uncover an invoice for a few hours a day.
 */
function invoiceAgeDays(dueDate: string | null, nowMs: number): number {
  if (!dueDate) return NaN;
  const due = new Date(dueDate).getTime();
  if (!Number.isFinite(due)) return NaN;
  return Math.floor((nowMs - due) / 86_400_000);
}

/**
 * How long a client gets to rebook on their own before the owner is asked to
 * chase them.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The cancellation email carries a booking button — the path a client cancels
 * through does not suppress it — and it reaches them the moment they cancel.
 * The row used to appear at that same moment, so the first thing the owner was
 * told to do was send a link that was already in the client's inbox.
 *
 * A day later the row means something it could not mean before: they had the
 * link and did not use it. That is worth a personal approach, and it is a
 * different task from the one the automation just did.
 *
 * ONLY the empty-slot case waits. Money held and a plan still charging appear
 * at once — nothing else is going to collect or return those, and a day's
 * delay there is a day of the client's money sitting in the wrong place.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const REBOOK_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * How far back the unmarked-meeting scan reads.
 *
 * Its own constant rather than borrowing the one above: that name describes a
 * different question, and a shared number is how two scans come to be tuned
 * against each other. Unlike the cancelled scan this one discards nothing after
 * the query, so the limit is a ceiling on work rather than a risk of hiding a
 * row — the newest are the ones an owner can still remember.
 */
const UNMARKED_SCAN_LIMIT = 200;

/**
 * How far back an unmarked meeting is still an ERRAND.
 *
 * Beyond this it is a record, not a question: an owner cannot usefully say
 * whether a client turned up seven months ago, and a card carrying a permanent
 * count of legacy rows is one people stop reading — which costs more than the
 * rows are worth. Nothing is deleted or decided; it simply stops being asked.
 */
const UNMARKED_MAX_AGE_DAYS = 90;

/** Invoices that have been issued and not settled. */
const ISSUED = ['sent', 'pending', 'overdue'];

function personName(row: { first_name?: string | null; last_name?: string | null; email?: string | null }) {
  return [row.first_name, row.last_name].filter(Boolean).join(' ') || row.email || 'Someone';
}

/** Never let one gap take the others down. */
async function safely(id: string, run: () => Promise<GapItem[]>): Promise<GapItem[]> {
  try {
    return await run();
  } catch (err) {
    logger.warn({ err, gap: id }, 'Gap could not be read');
    return [];
  }
}

/**
 * Somebody filled in a form and nobody has replied.
 *
 * The dashboard's original card, now expressed as a gap so the briefing and the
 * insight read the same definition rather than three near-copies of it.
 */
const enquiryUnanswered: GapDefinition = {
  id: 'enquiry_unanswered',
  blocksOn: 'owner',
  staleAfterHours: 0,
  action: 'send_booking_link',
  find: (userId, now) =>
    safely('enquiry_unanswered', async () => {
      const { data: contacts } = await supabaseServer
        .from('crm_contacts')
        /*
         * `source_metadata` carries WHICH CHANNEL brought this one.
         *
         * A mailbox lead and a website-form lead share a `source` on purpose —
         * it has to stay inside `FORM_SOURCES` or this very gap never sees the
         * contact, which is the identity `captureEnquiry` is built around. The
         * marker beside it is how the two can still be told apart, and until
         * now nothing read it: the card said "Website contact · just now" for
         * an email an agent had found and filed, with no sign it came from the
         * inbox at all.
         */
        /*
         * AND THE STRANGER WHO EMAILED IN (Learning Loop Phase A 5a-X).
         *
         * The receptionist files somebody who wrote to the mailbox with
         * `create_contacts` and the `email-enquiry` tag, no `source`. The old
         * source-only filter (form sources alone) never saw them: the owner got the alert
         * email and nothing on this card to act on. One read now selects both
         * kinds from what is already stored, so a contact filed before this
         * change shows too, and nothing is written or backfilled. `source` and
         * `tags` are read to tell the two apart (`enquiryJobFor`).
         */
        .select('id, first_name, last_name, email, custom_fields, source, tags, source_metadata, stage, created_at')
        .eq('user_id', userId)
        .or(ENQUIRY_CONTACT_FILTER)
        .gte('created_at', daysAgo(now, ENQUIRY_UNANSWERED_DAYS))
        .order('created_at', { ascending: true })
        .limit(50);

      const rows = contacts || [];
      if (rows.length === 0) return [];

      const [handled, closedStages] = await Promise.all([
        answeredOrBooked(userId, rows.map(r => ({ id: r.id as string, created_at: (r.created_at ?? null) as string | null }))),
        enquiryClosedStageKeys(userId),
      ]);

      return rows
        /* Answered (OD-9), or moved to a client, lost or archived stage (OD-10). */
        .filter(r => !handled.has(r.id) && !enquiryClosedByStage(r.stage as string | null, closedStages))
        .map(r => {
          const custom = (r.custom_fields ?? {}) as Record<string, unknown>;
          const note =
            str(custom.service_interest) ||
            str(custom.first_website_message) ||
            str(custom.last_website_message);
          /*
           * Named as a KEY, not a sentence: the gaps run server-side and this
           * route resolves no language, so a phrase composed here would reach
           * a Hebrew owner in English. The surface says it in their words.
           */
          const attribution = (r.source_metadata ?? null) as
            { via?: string; provider?: string } | null;
          /* OQ-14: only the owner answers somebody who emailed in. The row
             carries its own job, so no automatic sender can take it. */
          const jobId = enquiryJobFor({
            source: r.source as string | null,
            tags: (r.tags ?? null) as string[] | null,
          });

          /* The service they named and what they wrote, kept apart so the
             card can say each in its own place. `note` is unchanged. */
          const serviceInterest = str(custom.service_interest);
          const enquiryMessage =
            str(custom.first_website_message) || str(custom.last_website_message);
          return {
            contactId: r.id,
            name: personName(r),
            note,
            since: r.created_at as string,
            ...(serviceInterest ? { serviceInterest } : {}),
            ...(enquiryMessage ? { enquiryMessage } : {}),
            ...(jobId === 'email_enquiry'
              ? { via: EMAIL_ENQUIRY_VIA, jobId }
              : attribution?.via
                ? { via: attribution.via }
                : {}),
            /* WHICH mailbox the agent was reading. Stored beside `via` by
               `captureEnquiry` and, like it, a key rather than a sentence. */
            ...(attribution?.provider ? { viaProvider: attribution.provider } : {}),
          };
        });
    }),
};

/**
 * Somebody asked what it costs and nothing has been written.
 *
 * Stale immediately — the client is already waiting by the time the row exists,
 * and unlike an enquiry there is no link that answers it. Only the owner can.
 */
const quoteUnwritten: GapDefinition = {
  id: 'quote_unwritten',
  blocksOn: 'owner',
  staleAfterHours: 0,
  action: 'write_quote',
  find: (userId, now) =>
    safely('quote_unwritten', async () => {
      /*
       * TWO WAYS A CLIENT ENDS UP WAITING ON A PRICE, AND THIS USED TO SEE ONE.
       *
       * ─────────────────────────────────────────────────────────────────────
       * (a) They filled in the quote form. `source = 'quote_request'`, no
       *     booking, no proposal. That is what this gap originally found, and
       *     it is still found below.
       *
       * (b) They BOOKED a consultation on a quote-priced service, the meeting
       *     happened, and no price followed. Their contact row is stamped
       *     `website_booking`, so the source filter excluded every one of them.
       *
       * (b) is the common route and it was invisible. The CRM derives its
       *     "Needs a quote" badge from the BOOKING (a `sale_mode: 'proposal'`
       *     service whose start time has passed with no live proposal), while
       *     this derived it from how the contact arrived — two definitions of
       *     one fact, and only the badge was looking at the right column.
       *
       * The cost was not cosmetic. `isQuietDay` says a waiting quote is never
       * a quiet day, and the briefing is skipped on a quiet day: an account
       * with a consultation held and unpriced had five consecutive briefings
       * suppressed as "nothing happened", with the badge amber on screen the
       * whole time.
       * ─────────────────────────────────────────────────────────────────────
       */
      const [formAsked, quotedBookings] = await Promise.all([
        supabaseServer
          .from('crm_contacts')
          .select('id, first_name, last_name, email, custom_fields, created_at')
          .eq('user_id', userId)
          .eq('source', QUOTE_SOURCE)
          .gte('created_at', daysAgo(now, 30))
          .order('created_at', { ascending: true })
          .limit(50),
        /*
         * Quote-priced services first, then their past bookings. Two reads
         * rather than an embed: PostgREST rejects a whole select for one
         * unknown column, and a join here would take the gap down on any
         * database where `sale_mode` has not landed.
         */
        (async () => {
          const { data: services } = await supabaseServer
            .from('scheduling_services')
            .select('id, service_name')
            .eq('user_id', userId)
            .eq('sale_mode', 'proposal');

          const byService = new Map(
            (services || []).map(s => [s.id as string, s.service_name as string | null])
          );
          if (byService.size === 0) return { rows: [], byService };

          /*
           * The meeting is where the job gets scoped, so nothing is owed until
           * it has happened — and WHICH meetings happened is a question for the
           * appointments, not for the job.
           *
           * Ranging the booking on `start_time` missed every package: a job
           * whose hours live on its sessions has none, so a quote owed after a
           * six-session scoping was never raised. Matches the badge's
           * `meetingAhead`, which reads the same table.
           */
          const held = await appointmentDetailsBetween(
            supabaseServer,
            userId,
            daysAgo(now, 90),
            now.toISOString()
          );
          const scopedJobs = [...new Set(held.map(a => a.bookingId))];

          if (scopedJobs.length === 0) return { rows: [], byService };

          const { data: bookings } = await supabaseServer
            .from('scheduling_bookings')
            .select('id, contact_id, service_id, start_time, created_at, meeting_status, outcome_by, outcome_at')
            .eq('user_id', userId)
            .in('id', scopedJobs)
            .in('service_id', [...byService.keys()])
            // Cancelling is the one mark that ends a quoted job.
            .neq('status', 'cancelled')
            .order('start_time', { ascending: true })
            .limit(50);

          return { rows: bookings || [], byService };
        })(),
      ]);

      const formRows = formAsked.data || [];
      const bookingRows = quotedBookings.rows.filter(b => b.contact_id);

      const contactIds = [
        ...new Set([...formRows.map(r => r.id as string), ...bookingRows.map(b => b.contact_id as string)]),
      ];
      if (contactIds.length === 0) return [];

      /*
       * Which of these already have a price in front of them.
       *
       * `superseded` is deliberately NOT in this set. It means a revision
       * replaced this version — and `markSuperseded` only ever writes it
       * alongside creating that revision, so the successor is normally what
       * counts. When the chain ends on `superseded` with nothing after it, the
       * client is holding no valid quote at all, which is this gap exactly.
       *
       * `declined` and `expired` are also absent, and that IS how they were
       * handled before: a refused price is a different conversation from one
       * never given, and the drawer already routes it back to the owner.
       */
      /*
       * `stopped` AND `withdrawn` BELONG HERE, AND LEAVING THEM OUT WAS THE BUG.
       *
       * ─────────────────────────────────────────────────────────────────────
       * This set answers one question: has a price already been written for
       * this person? Not "is a price still live" — the row's own sentence is
       * "they asked for a price, and nothing has been written yet", and that is
       * false the moment any quote exists.
       *
       * `stopped` means ACCEPTED, started, and ended early. The migration that
       * added it says so outright: "Acceptance stays a historical fact… this
       * records how the job ENDED, never that it was not agreed." So a client
       * whose job was agreed and later stopped was being reported as somebody
       * waiting for a first price. On the reporting account `stopped` is the
       * MOST COMMON proposal status — 12 rows of 35 — so this was not an edge
       * case, it was the common one.
       *
       * `withdrawn` is the owner taking back a quote they wrote. Also written.
       *
       * The three still absent are deliberate and unchanged: `declined` and
       * `expired` are a refused or lapsed price, which is a different
       * conversation from one never given, and `superseded` means a revision
       * replaced this version — `markSuperseded` only ever writes it alongside
       * creating the successor, so the successor is what counts.
       * ─────────────────────────────────────────────────────────────────────
       */
      const LIVE_PROPOSAL = ['draft', 'sent', 'viewed', 'accepted', 'stopped', 'withdrawn'];

      const { data: proposals } = await supabaseServer
        .from('proposals')
        .select('contact_id')
        .eq('user_id', userId)
        .in('contact_id', contactIds)
        .in('status', LIVE_PROPOSAL);

      const quoted = new Set((proposals || []).map(p => p.contact_id as string));

      /* Names for the booking-sourced half, which the form half already has. */
      const { data: bookingContacts } = bookingRows.length
        ? await supabaseServer
            .from('crm_contacts')
            .select('id, first_name, last_name, email')
            .eq('user_id', userId)
            .in('id', bookingRows.map(b => b.contact_id as string))
        : { data: [] };

      const nameById = new Map(
        (bookingContacts || []).map(c => [c.id as string, personName(c)])
      );

      const items: GapItem[] = [];
      /* One row per person, not per booking: the gap is "they are waiting on a
         price from you", and two consultations do not make two of those. */
      const seen = new Set<string>();

      for (const r of formRows) {
        if (quoted.has(r.id as string) || seen.has(r.id as string)) continue;
        seen.add(r.id as string);
        const custom = (r.custom_fields ?? {}) as Record<string, unknown>;
        items.push({
          contactId: r.id as string,
          name: personName(r),
          note: str(custom.service_interest) || str(custom.quote_service_name),
          since: r.created_at as string,
        });
      }

      for (const b of bookingRows) {
        const contactId = b.contact_id as string;
        if (quoted.has(contactId) || seen.has(contactId)) continue;
        seen.add(contactId);
        items.push({
          contactId,
          name: nameById.get(contactId) || 'Someone',
          note: quotedBookings.byService.get(b.service_id as string) ?? undefined,
          /* The meeting, not the contact's creation date: that is when the
             owner started owing them an answer. */
          since: b.start_time as string,
          /*
           * THE CONSULTATION THE QUOTE IS FOR.
           *
           * Omitted until now, though it was sitting in `b` the whole time. The
           * "write a quote" button navigates to the contact's bookings, and the
           * control it is sending the owner to — the proposal builder — is a
           * prop of the booking ROW, reachable only once that row is expanded.
           * With no booking named, the link opened an unexpanded list five rows
           * to a page and left the owner to find a consultation that, by the
           * time this gap is worth showing, is usually not on the first page.
           */
          entityId: b.id as string,
          /* When it was booked, for the card's timeline. */
          bookedAt: str(b.created_at),
          /* Whether the meeting was marked, and by a person: "you marked it". */
          ...(b.meeting_status === 'held' && b.outcome_by && b.outcome_by !== 'system'
            ? { heldAt: str(b.outcome_at) ?? (b.start_time as string) }
            : {}),
        });
      }

      /* What they have already paid you, for "they have paid you". */
      await quietly('quote_unwritten', 'client money', () =>
        addClientMoney(userId, items, { total: true })
      );

      return items;
    }),
};

/**
 * A quote was written and never sent.
 *
 * Worse than unwritten, not better: the work is done and the client still has
 * nothing. A draft sitting in the builder is the easiest gap on this list to
 * close and the easiest to forget.
 */
const quoteUnsent: GapDefinition = {
  id: 'quote_unsent',
  blocksOn: 'owner',
  staleAfterHours: 0,
  action: 'send_quote',
  find: userId =>
    safely('quote_unsent', async () => {
      const { data } = await supabaseServer
        .from('proposals')
        .select('id, contact_id, title, total, currency, created_at, booking_id, package_booking_id, contact:crm_contacts(first_name, last_name, email)')
        .eq('user_id', userId)
        .eq('status', 'draft')
        .order('created_at', { ascending: true })
        .limit(50);

      const items: GapItem[] = (data || []).map(row => {
        const contact = (Array.isArray(row.contact) ? row.contact[0] : row.contact) || {};
        return {
          contactId: row.contact_id as string,
          name: personName(contact),
          note: str(row.title),
          since: row.created_at as string,
          entityId: row.id as string,
          /* The booking the quote sits on, so "Open the quote" lands on it in
             the client's bookings, where the quote is drawn, not on the client. */
          bookingId: ((row.package_booking_id as string | null) ?? (row.booking_id as string | null)) ?? undefined,
          value: Number(row.total) || undefined,
          currency: str(row.currency) || undefined,
        };
      });
      /* Its own date, and the client's last other quote. */
      await quietly('quote_unsent', 'quote trail', () =>
        addQuoteTrail(userId, items, { lastQuote: true })
      );
      return items;
    }),
};

/**
 * A quote is out and the client has not answered.
 *
 * Reported, never actioned. The owner has done their part; a card telling them
 * to do it again would be wrong, and chasing is a judgement call about a
 * relationship rather than a button.
 */
/**
 * An invoice the platform raised and never managed to send.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS ROW EXISTS (VERY IMPORTANT TO THE OWNER)
 *
 * An invoice stays `draft` until its email has actually gone. When the send
 * fails (a bounced address, a mail-provider outage, the recipient guard
 * outside production), it stays a draft for ever, and a draft is not an
 * issued bill: `invoice_unpaid` reads only `sent`/`pending`/`overdue`, the
 * chaser never reminds anyone about it, and the morning briefing leaves it out
 * of what is owed. Yet the session table counts it in "left to collect". So
 * the client owes money they were never asked for, and nothing says so.
 *
 * Measured 2026-12-01: INV-00022, a no-show charge for session 3 of a package,
 * raised 27 Nov, its email recorded `failed`, still a draft four days later
 * and on no surface at all. Five such drafts on the platform, every one raised
 * by a payment stage.
 *
 * WHICH DRAFTS: only ones the PLATFORM raised, which was meant to send them at
 * once. A payment stage points at it, or it was auto-generated for a booking.
 * An invoice an owner is still writing by hand is a draft on purpose and is
 * never named here.
 *
 * The hour's grace (`staleAfterHours`) keeps a send still in flight off the
 * card: billing claims the stage, raises the draft and sends it in one go.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const invoiceUnsent: GapDefinition = {
  id: 'invoice_unsent',
  blocksOn: 'owner',
  staleAfterHours: 1,
  action: 'deliver_invoice',
  find: userId =>
    safely('invoice_unsent', async () => {
      const { data: drafts } = await supabaseServer
        .from('payment_invoices')
        .select('id, contact_id, amount, currency, created_at, client_name, booking_id, invoice_number, internal_notes, line_items')
        .eq('user_id', userId)
        .eq('status', 'draft')
        .is('sent_at', null)
        .order('created_at', { ascending: true })
        .limit(50);

      const candidates = (drafts || []).filter(
        row => row.contact_id && (Number(row.amount) || 0) > 0
      );
      if (candidates.length === 0) return [];

      /* Which of them a payment stage raised. */
      const staged = new Set<string>();
      /* When the stage behind each was marked done, for "marked done". */
      const doneAt = new Map<string, string>();
      for (const ids of chunked(candidates.map(row => row.id as string))) {
        const { data: stages } = await supabaseServer
          .from('payment_plan_installments')
          .select('invoice_id, completed_at')
          .eq('user_id', userId)
          .in('invoice_id', ids);
        for (const stage of stages || []) {
          if (stage.invoice_id) staged.add(stage.invoice_id as string);
          const completed = str((stage as { completed_at?: unknown }).completed_at);
          if (stage.invoice_id && completed) doneAt.set(stage.invoice_id as string, completed);
        }
      }

      const items: GapItem[] = candidates
        .filter(
          row =>
            staged.has(row.id as string) ||
            String(row.internal_notes ?? '').startsWith('Auto-generated for booking')
        )
        .map(row => {
          const lines = Array.isArray(row.line_items) ? row.line_items : [];
          const firstLine = lines[0] as { description?: unknown } | undefined;
          return {
            contactId: row.contact_id as string,
            name: str(row.client_name) || 'Someone',
            /* What it is for, e.g. "CleanUp office quotation: Meeting 3". */
            note: str(firstLine?.description) || str(row.invoice_number) || undefined,
            since: row.created_at as string,
            entityId: row.id as string,
            bookingId: (row.booking_id as string | null) ?? undefined,
            value: Number(row.amount) || undefined,
            currency: str(row.currency) || undefined,
            workDoneAt: doneAt.get(row.id as string),
          };
        });

      /* The booking: when it was made, and when its meeting was marked held
         where no stage said when the work was done. */
      await quietly('invoice_unsent', 'booking dates', async () => {
        const rows = await bookingRows(
          userId,
          items.map(i => i.bookingId).filter(Boolean) as string[],
          'id, created_at, outcome_at, meeting_status'
        );
        for (const item of items) {
          const row = item.bookingId ? rows.get(item.bookingId) : undefined;
          if (!row) continue;
          item.bookedAt = str(row.created_at);
          if (!item.workDoneAt && row.meeting_status === 'held') item.workDoneAt = str(row.outcome_at);
        }
      });
      /* Their last payment, for "their last payment". */
      await quietly('invoice_unsent', 'client money', () =>
        addClientMoney(userId, items, { last: true })
      );
      return items;
    }),
};

const quoteAwaitingClient: GapDefinition = {
  id: 'quote_awaiting_client',
  blocksOn: 'client',
  staleAfterHours: 72,
  /*
   * It had none, and it was the only client-blocked gap without one: an unpaid
   * invoice is chased, an outstanding form is chased, an upcoming meeting is
   * reminded about, and an unanswered quote reached nobody. The action is what
   * lets `chase_quotes` hang off it.
   */
  action: 'chase_quote',
  find: (userId, now) =>
    safely('quote_awaiting_client', async () => {
      const { data } = await supabaseServer
        .from('proposals')
        .select('id, contact_id, status, title, total, currency, sent_at, booking_id, package_booking_id, contact:crm_contacts(first_name, last_name, email)')
        .eq('user_id', userId)
        .in('status', ['sent', 'viewed'])
        .lt('sent_at', hoursAgo(now, 72))
        /*
         * ── ONE QUOTE, ONE CARD ───────────────────────────────────────────────
         *
         * A quote with a live deadline belongs to `quote_deadline_unanswered`,
         * which asks the same question about the same rows (`status in (sent,
         * viewed)`) and answers it better: it carries the date the offer lapses.
         * This gap had no deadline condition at all, so that gap was a strict
         * subset of it and every quote with a future `valid_until` produced TWO
         * cards about one object. Nothing dedupes by `entityId` across gaps, so
         * both reached the owner.
         *
         * Reported on a live account (2026-11-16): an expired quote was extended
         * from the 13th to the 17th, which flipped its status back to `sent` and
         * so turned the single `quote_expired` card into two — read, reasonably,
         * as "the old card is still there".
         *
         * Null is kept: a quote with no expiry date has no deadline gap to own
         * it, and it is exactly the one that goes quiet forever. A date already
         * in the past is kept too, for the window between lapsing and the hourly
         * `expireLapsedQuotes` writing the state.
         */
        .or(`valid_until.is.null,valid_until.lt.${now.toISOString().slice(0, 10)}`)
        .order('sent_at', { ascending: true })
        .limit(50);

      const items: GapItem[] = (data || []).map(row => {
        const contact = (Array.isArray(row.contact) ? row.contact[0] : row.contact) || {};
        return {
          contactId: row.contact_id as string,
          name: personName(contact),
          note: str(row.title),
          since: (row.sent_at as string) || new Date().toISOString(),
          entityId: row.id as string,
          /* The booking the quote sits on, so "Open the quote" lands on it in
             the client's bookings, where the quote is drawn, not on the client. */
          bookingId: ((row.package_booking_id as string | null) ?? (row.booking_id as string | null)) ?? undefined,
          /* Opened or not. The gap already filters on `status in (sent, viewed)`
             and threw the answer away; chasing someone who has not opened it is a
             different message from chasing someone who read it and went quiet. */
          contextKey:
            row.status === 'viewed'
              ? 'gaps.context.quote_viewed'
              : 'gaps.context.quote_unopened',
          value: Number(row.total) || undefined,
          currency: str(row.currency) || undefined,
        };
      });
      /* When they opened it, its date, and the chases already sent. */
      await quietly('quote_awaiting_client', 'quote trail', () => addQuoteTrail(userId, items));
      return items;
    }),
};

/**
 * An appointment is coming and the intake form has not come back.
 *
 * The client is the blocker, but the owner is the one who walks into the room
 * unprepared — which is why it is reported rather than silently waited on.
 * `IntakeReminderService` already chases once, a day before; this is what is
 * left after that chase did not work.
 */
const intakeOutstanding: GapDefinition = {
  id: 'intake_outstanding',
  blocksOn: 'client',
  staleAfterHours: 0,
  action: 'chase_intake',
  find: (userId, now) =>
    safely('intake_outstanding', async () => {
      const { data } = await supabaseServer
        .from('scheduling_bookings')
        .select('id, contact_id, start_time, intake_sent_at, intake_reminded_at, contact:crm_contacts(first_name, last_name, email)')
        .eq('user_id', userId)
        .eq('status', 'confirmed')
        .not('intake_sent_at', 'is', null)
        .is('intake_completed_at', null)
        .gte('start_time', now.toISOString())
        .lte('start_time', daysFromNow(now, 7))
        .order('start_time', { ascending: true })
        .limit(50);

      /*
       * ── JUDGED BY THE NEXT MEETING, NOT THE BOOKING'S FIRST HOUR ────────────
       *
       * The form is per booking, but what it prepares for is the booking's NEXT
       * unanswered meeting. Read off the booking's own clock, a make-up moved
       * to next week was "in the past" and never chased, a meeting moved out of
       * the week was chased for an hour that no longer happens, and a package
       * (no hour on the container) was never chased at all (ClickUp
       * 1gaepaw0wjg). So the unanswered meetings of the coming week name their
       * bookings too, and every booking is kept only if its next unanswered
       * meeting falls inside the week. One row per booking, as before: the
       * chase is for the form, and there is one form.
       *
       * No meeting rows, or a failed read: the booking's own time, as before.
       * ───────────────────────────────────────────────────────────────────────
       */
      const nowMs = now.getTime();
      const untilMs = Date.parse(daysFromNow(now, 7));
      const byOwnClock = (data || []).filter(row => row.contact_id);
      const discovered = await readUnansweredMeetingsBetween(supabaseServer, userId, {
        from: now.toISOString(),
        to: daysFromNow(now, 7),
        limit: 100,
        ascending: true,
      });
      const known = new Set(byOwnClock.map(row => row.id as string));
      const extraIds = [...new Set(discovered.meetings.map(m => m.bookingId))].filter(id => !known.has(id));
      const wanted = new Set(extraIds);
      const extra: typeof byOwnClock = [];
      await quietly('intake_outstanding', 'bookings found by meeting', async () => {
        for (const ids of chunked(extraIds)) {
          const { data: more, error } = await supabaseServer
            .from('scheduling_bookings')
            .select('id, contact_id, start_time, status, intake_sent_at, intake_completed_at, intake_reminded_at, contact:crm_contacts(first_name, last_name, email)')
            .eq('user_id', userId)
            .eq('status', 'confirmed')
            .not('intake_sent_at', 'is', null)
            .is('intake_completed_at', null)
            .in('id', ids);
          if (error) throw error;
          for (const row of more || []) {
            const id = row.id as string;
            if (!wanted.has(id) || known.has(id) || !row.contact_id) continue;
            if (row.status !== 'confirmed' || !row.intake_sent_at || row.intake_completed_at) continue;
            known.add(id);
            extra.push(row);
          }
        }
      });

      const candidates = [...byOwnClock, ...extra];
      const read = await readMeetingsForBookings(supabaseServer, userId, candidates.map(row => row.id as string));
      const facts: BookingMeetings = read.ok
        ? read
        : { ok: true, byBooking: groupMeetings(discovered.meetings) };

      const items: GapItem[] = candidates
        .map(row => ({ row, slot: nextUpcomingSlot(clockOf(row), facts, nowMs) }))
        .filter(({ slot }) => slot !== null && Date.parse(slot.start) <= untilMs)
        .sort((a, b) => Date.parse(a.slot!.start) - Date.parse(b.slot!.start))
        .slice(0, 50)
        .map(({ row, slot }) => {
          const contact = (Array.isArray(row.contact) ? row.contact[0] : row.contact) || {};
          const at = slot!.start;
          return {
            contactId: row.contact_id as string,
            name: personName(contact),
            since: (row.intake_sent_at as string) || at,
            entityId: row.id as string,
            /* Opens the session the form is for. Absent on a legacy booking. */
            meetingId: slot!.meetingId ?? undefined,
            /* The session the form is for: the next meeting, not the first hour. */
            bookingWhen: at,
            intakeSentAt: str(row.intake_sent_at),
            /* The one reminder `IntakeReminderService` sends, where it went. */
            intakeRemindedAt: str((row as { intake_reminded_at?: unknown }).intake_reminded_at),
          };
        });
      /* Whether the session is paid. */
      await addBookingPaid(userId, items, item => item.entityId);
      return items;
    }),
};

/**
 * An invoice was issued and nobody has paid it.
 *
 * The briefing already reports what is owed; this exists so the same fact is
 * available to the dashboard and the insight without a second query that
 * defines "owed" slightly differently.
 */
const invoiceUnpaid: GapDefinition = {
  id: 'invoice_unpaid',
  blocksOn: 'client',
  staleAfterHours: 0,
  action: 'chase_payment',
  find: (userId, now, coverage) =>
    safely('invoice_unpaid', async () => {
      const { data } = await supabaseServer
        .from('payment_invoices')
        /* `booking_id` so the card can open the appointment this invoice is FOR.
           The invoice id is what the chase posts to, which is a different
           question from what the owner wants to look at. */
        /*
           `invoice_number`, `line_items` and `payment_terms` are for the card,
           not for the test below: which document this is, what it was for, and
           on what terms. Three more columns on a read this gap was already
           making — see `GapItem.invoiceNumber`. */
        .select(
          'id, contact_id, amount, currency, due_date, created_at, client_name, booking_id, invoice_number, line_items, payment_terms'
        )
        .eq('user_id', userId)
        .in('status', ISSUED)
        .order('due_date', { ascending: true })
        .limit(50);

      /*
       * ───────────────────────────────────────────────────────────────────────
       * NOT YET DUE IS NOT A TASK.
       *
       * This selected every ISSUED invoice and offered "Chase payment" on each,
       * so an invoice raised last week on thirty-day terms arrived on the card
       * as something the owner should act on. Pressing it asks a client for
       * money they do not owe yet, in the owner's name — and five real
       * invoices went out that way from the sibling path before the chase
       * itself learned to refuse.
       *
       * Whole days: somebody has until the end of the day they were given, so
       * an invoice falling due today is not a task this morning.
       *
       * An invoice with NO due date is excluded here too. It is not nothing —
       * `invoice_no_due_date` is the card that asks the owner to supply one —
       * but it is not a debt anybody is late on, and guessing a date from the
       * issue date is how the early chases started.
       * ───────────────────────────────────────────────────────────────────────
       */
      /*
       * TODAY ON THE BUSINESS'S CALENDAR, not in UTC. `due_date` is a calendar
       * date the owner gave their client, so "is it past" has to be asked on
       * the owner's clock: in UTC the day turns two or three hours away from
       * Israel's midnight, so for those hours an invoice read as late (or not
       * yet late) a day out of step with the owner's own calendar.
       *
       * `user_preferences.timezone` is the authority (CLAUDE.md § Currency &
       * Timezone). Not set, unreadable or not a zone `Intl` knows: UTC, which
       * is exactly what this compared before (`businessDateKey` validates it).
       */
      const zone = await userPreferencesRepository.findTimezone(userId);
      const todayKey = businessDateKey(new Date(now), zone.data ?? FALLBACK_TIMEZONE);

      const owing = (data || []).filter(row => {
        if (!row.contact_id) return false;

        const dueKey = row.due_date ? String(row.due_date).slice(0, 10) : null;
        return Boolean(dueKey && dueKey < todayKey);
      });

      /*
       * ───────────────────────────────────────────────────────────────────────
       * HAS THE CHASER RUN OUT OF MOVES ON THIS ONE?
       *
       * `chase_invoices` works a finite schedule — the owner sets the days
       * past due, typically three of them — and then it is finished. The
       * invoice is no less unpaid afterwards; it simply has nobody left
       * working it.
       *
       * That is the moment it becomes the owner's again, and the moment this
       * gap is allowed back onto the Needs-you card even though the chaser is
       * switched ON. Before it, the row would be telling the owner to do the
       * thing a robot is actively doing.
       *
       * Read off the QUEUE rather than counting days: `payment_reminders`
       * holds one row per scheduled reminder, so "nothing pending or in
       * flight, and at least one actually went" is the same sentence as "it
       * has been chased and there is no more chasing coming". Cancelled rows
       * are not sends and are deliberately not counted — a schedule the owner
       * called off never ran.
       *
       * Absent, not false, where it has not finished: the route only looks for
       * `true`, and an invoice nobody has queued a reminder for yet is not a
       * chaser that gave up.
       * ───────────────────────────────────────────────────────────────────────
       */
      const spent = new Set<string>();
      const invoiceIds = owing.map(row => row.id as string);

      /*
       * The business's own milestone list, for the second test below.
       * `overdueMilestones` owns the default and the fallback — see its note on
       * why this must not be a third copy of the default. (The default
       * schedule, owner decision 2026-12-09: the chaser writes 3 days before,
       * on the due day, then 3 and 7 days overdue; the collection agent from
       * day 8; never two invoice emails to one client within 3 days.)
       */
      const { data: reminderProfile } = await supabaseServer
        .from('business_profiles')
        /*
         * The switch, so the card can tell "the chaser will get to this on the
         * 4th" from "the chaser is switched off, so nothing will". Both read
         * "no reminder queued" without it.
         *
         * `chase_invoices_enabled`, THE COLUMN THE SENDER READS (Learning Loop
         * Phase A, SA finding F-1). This read `payment_reminder_enabled`, which
         * defaults TRUE, has no UI and has gated nothing since 2026-11-09
         * (`f9acad90`): `chase_invoices_enabled` gates every reminder type. So
         * a business with the invoice chaser off was told its overdue
         * reminders would go (by default on days 3 and 7) and none went out.
         */
        .select('payment_overdue_reminder_days, chase_invoices_enabled')
        .eq('user_id', userId)
        .maybeSingle();
      const milestones = (reminderProfile?.payment_overdue_reminder_days ?? null) as
        | number[]
        | null;
      /*
       * `=== true`, not `!== false`: the column defaults to false, and a
       * missing row or an unreadable one must not promise a reminder. The
       * honest failure is "nothing is coming", which leaves the owner the
       * button; the other way round is a promise nobody keeps.
       */
      const chaseOn = reminderProfile?.chase_invoices_enabled === true;

      const queued = new Set<string>();
      /*
       * WHAT THE PLATFORM HAS ALREADY DONE ABOUT THIS INVOICE.
       *
       * "The platform has reminded them twice, the next goes on 4 December" is
       * the single most useful sentence this card can say: without it the
       * owner cannot tell whether chasing by hand would be the second ask or
       * the fourth.
       *
       * Both ride on reads this gap already makes, but DIFFERENT ones, and the
       * split is deliberate:
       *
       *   nextDue  the overdue read — only an overdue reminder is a chase
       *   sentOn   the all-types read — every message the client received
       *
       * Filling `sentOn` from the overdue read undercounted: an invoice sent a
       * courtesy `due_today` note and then an overdue chase reported one
       * reminder when the client had had two emails.
       */
      const sentOn = new Map<string, number[]>();
      const nextDue = new Map<string, number>();
      for (const ids of chunked(invoiceIds)) {
        const { data: reminders } = await supabaseServer
          .from('payment_reminders')
          .select('invoice_id, status, reminder_type, scheduled_at, sent_at')
          .eq('user_id', userId)
          /*
           * OVERDUE ONLY, and this was wrong before.
           *
           * The table also holds `upcoming_due` and `due_today` rows, which the
           * pre-due half of the schedule sends and which answer to a different
           * switch entirely. Counting those meant an invoice whose only reminder
           * was a courtesy note BEFORE it fell due read as "the chaser has
           * worked this", and the row stayed hidden on the strength of a
           * message about a debt that did not exist yet.
           *
           * Stated in the query AND below. A filter that silently stopped
           * matching would put these invoices straight back into the blind
           * spot this whole change exists to close.
           */
          .eq('reminder_type', 'overdue')
          .in('invoice_id', ids);
        for (const reminder of reminders || []) {
          const invoiceId = reminder.invoice_id as string | null;
          if (!invoiceId) continue;
          if (reminder.reminder_type !== 'overdue') continue;
          const status = reminder.status as string;
          if (status === 'pending' || status === 'processing') {
            queued.add(invoiceId);
            /* The EARLIEST queued one, which is the next the client will get. */
            const due = Date.parse(String(reminder.scheduled_at ?? ''));
            if (Number.isFinite(due)) {
              const held = nextDue.get(invoiceId);
              if (held === undefined || due < held) nextDue.set(invoiceId, due);
            }
          }
        }
      }

      /*
       * When each invoice last had ANY reminder, for the spacing rule.
       *
       * A separate read on purpose: the one above is overdue-only for the
       * reason it states, and must stay so. This one asks a different
       * question. `processOverdueItems` refuses a step that lands within
       * `MIN_HOURS_BETWEEN_REMINDERS` of any earlier reminder about the same
       * invoice, a "due today" note included, so whether the next step will
       * really go out depends on the last send of every kind.
       */
      const lastSentAt = new Map<string, number>();
      /* When the AGENT's own last statement named each invoice
         (`isAgentStatement`), for its weekly cadence on the card. */
      const agentLastAt = new Map<string, number>();
      /* When the OWNER last pressed "send a reminder" on each invoice. The
         chase writes `metadata.askedByAPerson` for exactly this: so the card
         can say "you reminded them today" instead of crediting the platform
         and recommending the chase the owner has just made. */
      const ownerLastAt = new Map<string, number>();
      const ownerCount = new Map<string, number>();
      for (const ids of chunked(invoiceIds)) {
        const { data: sentRows } = await supabaseServer
          .from('payment_reminders')
          .select('invoice_id, status, sent_at, metadata')
          .eq('user_id', userId)
          .eq('status', 'sent')
          .in('invoice_id', ids);
        for (const reminder of sentRows || []) {
          const invoiceId = reminder.invoice_id as string | null;
          if (!invoiceId || reminder.status !== 'sent') continue;
          const at = Date.parse(String(reminder.sent_at ?? ''));
          if (!Number.isFinite(at)) continue;
          lastSentAt.set(invoiceId, Math.max(lastSentAt.get(invoiceId) ?? 0, at));
          if (isAgentStatement(reminder.metadata as Record<string, unknown> | null)) {
            agentLastAt.set(invoiceId, Math.max(agentLastAt.get(invoiceId) ?? 0, at));
          }
          /*
           * AND THE CARD'S COUNT, FROM THIS READ RATHER THAN THE OVERDUE ONE.
           *
           * "Has anybody already asked them?" is a question about EVERY
           * message the client received about this invoice, not just the
           * overdue class. Collected from the overdue-only read first, which
           * undercounted: an invoice sent a `due_today` courtesy note and then
           * an overdue chase showed "Reminders sent 1" when the client had
           * had two emails.
           *
           * The overdue filter above must stay overdue-only — see its note —
           * because it answers a different question: whether the chaser has
           * work left. This read is already all-types for exactly the same
           * reason the spacing rule is, so the count belongs here.
           */
          const list = sentOn.get(invoiceId) ?? [];
          list.push(at);
          sentOn.set(invoiceId, list);

          if ((reminder.metadata as { askedByAPerson?: boolean } | null)?.askedByAPerson) {
            ownerLastAt.set(invoiceId, Math.max(ownerLastAt.get(invoiceId) ?? 0, at));
            ownerCount.set(invoiceId, (ownerCount.get(invoiceId) ?? 0) + 1);
          }
        }
      }

      /*
       * WHEN THE OWNER LAST WROTE TO THEM PERSONALLY, from this card.
       *
       * Once the chaser has finished, the card offers "Write to them
       * yourself", and the note goes out as an `email` activity on the
       * invoice (`gaps/reply`, action `write`). Read back so the card opens on
       * "you wrote to them" after a reload instead of an empty box. Within a
       * week only: after that the owner may well want to write again.
       */
      const ownerWroteAt = new Map<string, string>();
      if (invoiceIds.length) {
        const weekAgo = new Date(new Date(now).getTime() - 7 * 86_400_000).toISOString();
        for (const ids of chunked(invoiceIds)) {
          const { data: notes } = await supabaseServer
            .from('crm_activities')
            .select('source_entity_id, created_at')
            .eq('user_id', userId)
            .eq('activity_type', 'email')
            .eq('source_capability', 'needs_you_card')
            .in('source_entity_id', ids)
            .gte('created_at', weekAgo);
          for (const note of notes || []) {
            const invoiceId = note.source_entity_id as string | null;
            const at = note.created_at as string | null;
            if (!invoiceId || !at) continue;
            const held = ownerWroteAt.get(invoiceId);
            if (!held || at > held) ownerWroteAt.set(invoiceId, at);
          }
        }
      }

      /* Who is still working each invoice. See `GapItem.handledBy`.
         An INPUT to the "who handles this" resolver, not the answer (J-R4,
         Learning Loop Phase A slice 4): this says which sender still has work
         on the invoice; the gaps route asks `whoHandles` whether that sender
         can act (switched on, not gated) before the card says "handled". */
      const handledBy = new Map<string, 'chaser' | 'agent'>();
      const agentStoppedAt = new Map<string, { lastDay: number; overdueDays: number }>();

      /* The injected clock, not the wall clock. `findGaps` passes one so every
         gap in a pass measures from the same instant — and so this is testable
         against a fixed date. */
      const nowMs = new Date(now).getTime();
      /* Days past due after which an invoice is the agent's, not the chaser's. */
      const agentStartsAfter = agentStatementStartsAfter(milestones);

      /*
       * ── PER CLIENT: THE LAST INVOICE EMAIL OF ANYONE, AND THE AGENT'S OWN ───
       *
       * Owner decision 2026-12-09: the chaser works each invoice on its own
       * days; after the chaser's last overdue day the agent sends ONE weekly
       * statement per client listing every late invoice; and no client gets
       * two invoice emails within 3 calendar days (the pre-send gate). Both
       * dates on the card are therefore held by the CLIENT's history: the
       * spacing by anyone's last invoice email to them, the agent's cadence by
       * its own last statement. From the all-types read above, over this
       * client's late invoices.
       */
      const businessZone = zone.data ?? FALLBACK_TIMEZONE;
      const clientOf = (row: { contact_id?: unknown; id?: unknown }) =>
        (row.contact_id as string | null) ?? (row.id as string);
      const lastAnyToClient = new Map<string, number>();
      const agentLastToClient = new Map<string, number>();
      for (const row of owing) {
        const client = clientOf(row);
        const any = lastSentAt.get(row.id as string);
        if (any !== undefined) lastAnyToClient.set(client, Math.max(lastAnyToClient.get(client) ?? 0, any));
        const own = agentLastAt.get(row.id as string);
        if (own !== undefined) agentLastToClient.set(client, Math.max(agentLastToClient.get(client) ?? 0, own));
      }
      /* The first business day another invoice email may reach this client,
         by the gate's own helper; null when today is already allowed. */
      const spacingDayFor = (client: string): string | null => {
        const last = lastAnyToClient.get(client);
        if (last === undefined) return null;
        return nextAllowedInvoiceEmailDay(businessDateKey(new Date(last), businessZone), todayKey);
      };

      for (const row of owing) {
        const id = row.id as string;
        /* Something is still coming. The robot has it. */
        if (queued.has(id)) {
          handledBy.set(id, 'chaser');
          continue;
        }

        /*
         * ─────────────────────────────────────────────────────────────────────
         * AND THE AGENT, WHICH PICKS UP WHERE THE MILESTONE CHASER STOPS.
         *
         * `chased` means one `payment_reminders` row went out. For the
         * MILESTONE chaser that really does mean finished: it schedules its
         * whole round as `pending` up front, so the branch below is only
         * reached once nothing is left.
         *
         * `chase_overdue_invoices` does not work that way. It sends one chase
         * at a time, records it the same way, and comes back after its
         * cooldown for as long as the owner's stop rule allows. Falling
         * through to `chased` therefore marked an invoice SPENT the moment the
         * agent chased it — so the agent chasing was what raised the card
         * telling the owner to chase. Measured on a live account with both
         * running.
         *
         * Checked before `chased` because the agent's round outlives the
         * chaser's: days 1–7 belong to the milestones, 7 to the owner's stop
         * rule belong to the agent, and only after that is it the owner's
         * problem again. `coveredByAgent` reads that far edge from the owner's
         * own setting, so extending the agent extends this in the same action.
         * ─────────────────────────────────────────────────────────────────────
         */
        const overdueDays = invoiceAgeDays(row.due_date as string | null, nowMs);
        /*
         * ONLY AFTER THE CHASER'S LAST OVERDUE DAY (owner decision 2026-12-09).
         * `coveredByAgent` bounds the agent's END only, so every invoice from
         * day 1 up to the agent's stop day read "your agent is chasing this",
         * days 3 and 5 included, which are the chaser's (reported on a live
         * card: four invoices, all "agent"). The agent's start is the one rule
         * in `jobs/agentStatements.ts`, max(this business's last overdue
         * milestone, AGENT_TAIL_STARTS_AFTER_DAYS); inside it the invoice falls
         * through to the chaser test below, exactly as before.
         */
        if (
          Number.isFinite(overdueDays) &&
          overdueDays > agentStartsAfter &&
          coveredByAgent(coverage, 'invoice_unpaid', overdueDays)
        ) {
          handledBy.set(id, 'agent');
          continue;
        }
        /* The owner HAS a chasing agent and this invoice is past its last day:
           the card says so, or "nobody is chasing this" reads as if the agent
           were missing or broken. */
        const agentLastDay = coverage.get('invoice_unpaid');
        if (agentLastDay !== undefined && Number.isFinite(overdueDays) && overdueDays > agentLastDay) {
          agentStoppedAt.set(id, { lastDay: agentLastDay, overdueDays });
        }

        /*
         * ─────────────────────────────────────────────────────────────────────
         * CHASED ONCE IS NOT FINISHED.
         *
         * This read `if (chased.has(id)) spent.add(id)`, on the belief stated
         * above that the milestone chaser queues its whole round up front. It
         * does not: `processOverdueItems` writes one reminder on the day a
         * milestone falls and nothing for the steps after it. So an invoice
         * chased on day 1 was marked finished with days 3 and 7 still to come.
         *
         * Now asked of the schedule, chased or not: is a milestone today or
         * ahead that the spacing rule will let through? That one question also
         * covers the never-chased invoice past every milestone, below.
         * ─────────────────────────────────────────────────────────────────────
         */
        const last = lastSentAt.get(id);
        const hoursSinceLastSent =
          last === undefined ? null : Math.max(0, (nowMs - last) / 3_600_000);

        /*
         * ─────────────────────────────────────────────────────────────────────
         * NEVER CHASED, AND NEVER WILL BE.
         *
         * `processOverdueItems` sends only when the day count EQUALS a
         * milestone. Switch the chaser on while an invoice sits at day 13 with
         * overdue milestones {3,7} and no milestone will ever equal 13 again — the
         * invoice is uncovered permanently, in silence.
         *
         * Before this, such an invoice had no reminders at all, so it was not
         * `chased`; the chaser was on, so it was not `unmanned` either; and the
         * gap is `blocksOn: 'client'`, so `ownerGaps` had already stripped it.
         * The robot would not act and the card would not say so. Four real
         * invoices reached 13, 23, 24 and 31 days overdue that way.
         *
         * A missed cron run on the exact milestone day lands here too, which is
         * the same hole seen from the other side.
         * ─────────────────────────────────────────────────────────────────────
         */
        const daysOverdue = overdueDays;
        if (!Number.isFinite(daysOverdue)) continue;
        if (daysOverdue <= 0) continue;
        if (chaserWillSendAgain(daysOverdue, milestones, hoursSinceLastSent)) {
          handledBy.set(id, 'chaser');
        } else {
          spent.add(id);
        }
      }

      /*
       * ── THE STORY BEHIND THE INVOICE ────────────────────────────────────────
       *
       * "Ofir has not paid, ₪300, 36 days late" is a fact, and the owner's next
       * move was to open the booking to learn WHY it exists — on the row that
       * prompted this, the appointment had been missed and charged for. That is
       * the one clause the list was making them go and find.
       *
       * One extra read, over booking ids already in hand, and only when there are
       * any. A missing story costs a line; it must never cost the card.
       */
      const outcomeByBooking = new Map<string, string>();
      const bookingIds = [
        ...new Set(owing.map(row => row.booking_id as string | null).filter(Boolean)),
      ] as string[];

      if (bookingIds.length) {
        const { data: booked } = await supabaseServer
          .from('scheduling_bookings')
          .select('id, meeting_status')
          .eq('user_id', userId)
          .in('id', bookingIds);

        for (const booking of booked || []) {
          const outcome = booking.meeting_status as string | null;
          if (outcome) outcomeByBooking.set(booking.id as string, outcome);
        }
      }

      /*
       * ALL THREE OUTCOMES, INCLUDING `held`.
       *
       * This left `held` out on the reasoning that an appointment happening and
       * being billed is the ordinary case, and a line that never varies is one
       * readers stop seeing. Measured on the live card, that was wrong: of four
       * invoice rows carrying a booking, two were missed, one was held and one
       * had no outcome recorded. It varies, and `held` is precisely what tells
       * the owner this is an ordinary unpaid invoice rather than one of the two
       * beside it that are not.
       *
       * A row with no outcome yet still gets nothing — there is no story, and
       * saying "nobody has marked it" would describe a different gap.
       */
      const CONTEXT_FOR: Record<string, string> = {
        held: 'gaps.context.invoice_held',
        no_show: 'gaps.context.invoice_no_show',
        cancelled: 'gaps.context.invoice_cancelled',
      };

      /*
       * The rows that need the owner first, then the ones the platform is
       * still working. Stable within each half, so due-date order holds.
       * Every late invoice is listed either way: the owner asked to see them
       * all, with the handled ones saying so.
       */
      /*
       * WHEN THE AGENT CHASES NEXT, for invoices it is working.
       *
       * The milestone chaser queues its reminders, so `nextReminderAt` has a
       * date for it. The chasing agent queues nothing: it decides on each run.
       * So a Hebrew card under the agent said "your agent is on it" with no
       * next date, where an English card under the chaser named one.
       *
       * ── THE RULE (owner decision 2026-12-09) ─────────────────────────────────
       * The first agent run on or after ALL of:
       *   - this invoice's agent window opening (due + agent start + 1 day): an
       *     invoice joins the client's statement only once its own window opens
       *   - the agent's OWN last statement to this client + 7 days
       *   - anyone's last invoice email to this client + 3 calendar days, from
       *     08:00 business time on that day (the gate's spacing)
       * It counted every send to the client toward the 7 days, so the owner's
       * own press on Dec 6 dated every invoice Dec 13. One date per client is
       * right by design: one weekly statement lists everything owed.
       * ─────────────────────────────────────────────────────────────────────────
       */
      const agentNextChase = new Map<string, number>();
      if ([...handledBy.values()].includes('agent')) {
        try {
          const { data: scheduled } = await agentRepository.findScheduled(userId);
          const chaser = (scheduled ?? []).find(agent => {
            const config = (agent.agent_config ?? {}) as Record<string, Record<string, unknown>>;
            return config.business_os_automation?.id === 'chase_overdue_invoices' && agent.status === 'active';
          });
          /* No cast any more: the shared `Agent` type carries `next_run`, which
             is the real timestamptz column. It used to declare `next_run_at`,
             which the database has never had. */
          const nextRun = chaser?.next_run;
          const nextRunMs = nextRun ? Date.parse(String(nextRun)) : NaN;
          if (Number.isFinite(nextRunMs)) {
            const stepMs = runStepMs(chaser?.schedule_cron ?? null);
            const lastDay = coverage.get('invoice_unpaid');
            for (const row of owing) {
              if (handledBy.get(row.id as string) !== 'agent') continue;
              const client = clientOf(row);
              const dueKey = String(row.due_date ?? '').slice(0, 10);
              const opensMs = dueKey
                ? businessInstant(shiftBusinessDateKey(dueKey, agentStartsAfter + 1), '00:00', businessZone).getTime()
                : 0;
              const ownLast = agentLastToClient.get(client);
              const cadenceMs =
                ownLast === undefined ? 0 : ownLast + AGENT_STATEMENT_CADENCE_DAYS * 86_400_000;
              const spacingDay = spacingDayFor(client);
              const spacingMs = spacingDay ? businessInstant(spacingDay, '08:00', businessZone).getTime() : 0;
              const earliest = Math.max(opensMs, cadenceMs, spacingMs, nowMs);
              const at = firstRunOnOrAfter(nextRunMs, stepMs, earliest);
              /* Past its last day by then: it will not chase, so no date. */
              const lateThen = invoiceAgeDays(row.due_date as string | null, at);
              if (lastDay !== undefined && Number.isFinite(lateThen) && lateThen > lastDay) continue;
              agentNextChase.set(row.id as string, at);
            }
          }
        } catch (err) {
          logger.warn({ err, userId }, 'Could not work out the agent next chase');
        }
      }

      const ordered = [
        ...owing.filter(row => !handledBy.has(row.id as string)),
        ...owing.filter(row => handledBy.has(row.id as string)),
      ];

      return ordered.map(row => ({
        contactId: row.contact_id as string,
        name: str(row.client_name) || 'Someone',
        since: (row.due_date as string) || (row.created_at as string),
        entityId: row.id as string,
        /* The appointment this invoice is for, where there is one. Absent on an
           invoice raised on its own, and the card then opens the client. */
        bookingId: (row.booking_id as string | null) ?? undefined,
        contextKey:
          CONTEXT_FOR[outcomeByBooking.get(row.booking_id as string) ?? ''] ?? undefined,
        value: Number(row.amount) || undefined,
        currency: str(row.currency) || undefined,
        chaserDone: spent.has(row.id as string) || undefined,
        handledBy: handledBy.get(row.id as string),
        agentStoppedAfterDays: agentStoppedAt.get(row.id as string)?.lastDay,
        overdueDays: agentStoppedAt.get(row.id as string)?.overdueDays,
        /*
         * ─────────────────────────────────────────────────────────────────────
         * WHAT THE CARD NEEDS TO ANSWER "WHICH INVOICE, AND WHO HAS ASKED".
         *
         * Every one of these rides on a read this gap was already making. See
         * `GapItem.invoiceNumber` for why a one-line row did not need them and
         * a card does.
         * ─────────────────────────────────────────────────────────────────────
         */
        invoiceNumber: str(row.invoice_number) || undefined,
        raisedAt: (row.created_at as string | null) ?? undefined,
        paymentTerms: str(row.payment_terms) || undefined,
        /*
         * WHAT THE INVOICE IS FOR, from the document itself.
         *
         * `line_items[0].description` is what the client reads on the invoice
         * — "CleanUp office quotation: Meeting 7" — so the card and the
         * document name the same thing. The service row is not a reliable
         * source here: two thirds of live invoices carry no `service_id` at
         * all, because an invoice can be raised without one.
         */
        subject: (() => {
          const items = Array.isArray(row.line_items) ? row.line_items : [];
          const first = items[0] as { description?: unknown } | undefined;
          return str(first?.description) || undefined;
        })(),
        remindersSent: (sentOn.get(row.id as string) ?? []).length || undefined,
        /* How many of those the owner sent by hand, and when the last one went. */
        ownerReminders: ownerCount.get(row.id as string) || undefined,
        lastOwnerReminderAt: ownerLastAt.has(row.id as string)
          ? new Date(ownerLastAt.get(row.id as string) as number).toISOString()
          : undefined,
        /* When the owner last wrote to them personally about this invoice
           from the card, within the week. See `ownerWroteAt` above. */
        answeredAt: ownerWroteAt.get(row.id as string),
        reminderDates: (() => {
          const list = sentOn.get(row.id as string);
          if (!list || list.length === 0) return undefined;
          /* Oldest first: the card reads it as a trail, left to right. */
          return [...list].sort((a, b) => a - b).map(at => new Date(at).toISOString());
        })(),
        /*
         * ─────────────────────────────────────────────────────────────────────
         * WHEN THE NEXT CHASE GOES, WHICH IS NOT THE SAME AS WHAT IS QUEUED.
         *
         * A queued row wins where one exists — that is a reminder with a time
         * already on it. Where there is none, the schedule is still known:
         * `processOverdueItems` writes a reminder on the day its milestone
         * falls and nothing for the steps after it, so an invoice sitting
         * between two milestones has nothing queued and is nonetheless about
         * to be chased.
         *
         * Reading only the queue is what made the card say "No reminder is
         * queued for this invoice, so nothing will go out unless you send it"
         * about an invoice whose day-7 reminder was four days away. Reported
         * as plainly untrue, and it was.
         *
         * `nextChaseMilestone` is the chaser's own rule, including the spacing
         * floor, so this date is the one it will really send on.
         * ─────────────────────────────────────────────────────────────────────
         */
        nextReminderAt: (() => {
          const queuedAt = nextDue.get(row.id as string);
          if (queuedAt !== undefined) return new Date(queuedAt).toISOString();
          /* Under the agent: its next run, past the client's cooldown. */
          const agentAt = agentNextChase.get(row.id as string);
          if (agentAt !== undefined) return new Date(agentAt).toISOString();
          /* Switched off means nothing is coming, whatever the list says. */
          if (!chaseOn) return undefined;

          const due = row.due_date as string | null;
          if (!due) return undefined;
          const lastSent = lastSentAt.get(row.id as string);
          const milestone = nextChaseMilestone(
            invoiceAgeDays(due, nowMs),
            milestones,
            lastSent === undefined ? null : (nowMs - lastSent) / 3_600_000
          );
          if (milestone === null) return undefined;

          /*
           * And the client spacing (owner decision 2026-12-09): no two invoice
           * emails to one client within 3 calendar days. A milestone that
           * lands inside that window goes on the first allowed day, so the
           * card names the day it will really go, by the gate's own helper.
           */
          const milestoneKey = shiftBusinessDateKey(String(due).slice(0, 10), milestone);
          const lastToClient = lastAnyToClient.get(clientOf(row));
          const pushedTo =
            lastToClient === undefined
              ? null
              : nextAllowedInvoiceEmailDay(businessDateKey(new Date(lastToClient), businessZone), milestoneKey);
          const dayKey = pushedTo && pushedTo > milestoneKey ? pushedTo : milestoneKey;

          /* Midday on that day, not midnight: `due_date` is a DATE, and a bare
             date parses as UTC midnight, which renders as the day before in
             any timezone behind UTC. The hour is never shown. */
          return new Date(`${dayKey}T12:00:00Z`).toISOString();
        })(),
        /* The owner's own schedule, so the card can state it rather than imply
           it: by default "3 and 7 days after the due date" (with the courtesy
           3 days before and on the due day; the agent from day 8). */
        chaseDays: chaseOn ? overdueMilestones(milestones) : undefined,
        /*
         * ─────────────────────────────────────────────────────────────────────
         * AN AGENT EXISTS FOR EXACTLY THIS INVOICE, AND IT IS NOT SWITCHED ON.
         *
         * `chase_overdue_invoices` is catalogued to work the tail the
         * milestone chaser leaves behind — `worksAlongside: 'chase_invoices'`,
         * and its plan deliberately excludes anything still inside the
         * milestone days. The moment an invoice runs past the last milestone
         * is precisely the moment that agent becomes the right answer.
         *
         * Until now the owner could only find it through an insight, and the
         * detector that advertises it (`cash_ar_overdue`) needs an invoice
         * more than seven days past due — so they met the capability for the
         * first time at the moment its absence had already cost them. Asked
         * for directly: "so first you must mention it in the needs you card",
         * then "show it unconditionally".
         *
         * NOT GATED ON `spent`. The card says what WILL be possible if an
         * invoice runs past the reminders, which is true while the chaser is
         * still mid-schedule, and is the point: the owner learns it exists
         * before they need it rather than after.
         *
         * `coverage` is the live-agent map — a gap id is in it only when an
         * agent with a real schedule covers that gap. Absent therefore means
         * NOT INSTALLED, which is the only case worth saying anything about:
         * telling an owner they could switch on something already running is
         * the one way this line could be wrong.
         * ─────────────────────────────────────────────────────────────────────
         */
        offerAgent: coverage.has('invoice_unpaid') ? undefined : 'chase_overdue_invoices',
      }));
    }),
};


/**
 * A confirmed appointment that has not happened yet.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Not "stuck" like the other six. Nobody is waiting on anybody and nothing is
 * overdue — this exists so the card can say how many appointments the reminder
 * would cover, and so the enqueuer has something to schedule from.
 *
 * `eventAt` is the appointment's start, and it is the only date that can
 * schedule this: the reminder is due a chosen number of hours BEFORE the
 * meeting, where every other automation runs forward from when something got
 * stuck. `since` stays the booking's creation, so "how long" still means what
 * it means everywhere else.
 *
 * CONFIRMED ONLY. Reminding somebody about an appointment that was cancelled is
 * worse than not reminding them at all, and `pending` means the booking is not
 * settled — a payment outstanding, or a quote with no price yet — so a
 * confident "see you Tuesday" would be wrong.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const meetingUpcoming: GapDefinition = {
  id: 'meeting_upcoming',
  // The client is who must act on it: they have to turn up. This also keeps it
  // out of the owner's "things you must do" list while still powering the card.
  blocksOn: 'client',
  staleAfterHours: 0,
  action: null,
  find: (userId, now) =>
    safely('meeting_upcoming', async () => {
      const { data } = await supabaseServer
        .from('scheduling_bookings')
        .select('id, contact_id, start_time, created_at, payment_status, meeting_status, service:scheduling_services(service_name), contact:crm_contacts(first_name, last_name, email)')
        .eq('user_id', userId)
        .eq('status', 'confirmed')
        /*
         * And the meeting has not already been settled.
         *
         * `status = 'confirmed'` no longer means "still on": `markNoShow()` and
         * `cancel()` write `meeting_status` and leave the status alone. Without
         * this the gap sends "see you tomorrow" for an appointment that has
         * been marked missed or called off — and there are live rows in exactly
         * that state, carrying a settled outcome on a FUTURE date.
         *
         * `.is(null)` and not a NOT IN: `NULL NOT IN (…)` is NULL in SQL, so a
         * NOT IN would drop every unmarked booking and the reminder would stop
         * sending entirely.
         */
        .is('meeting_status', null)
        .gte('start_time', new Date(now).toISOString())
        .order('start_time', { ascending: true })
        .limit(50);

      const nowMs = new Date(now).getTime();
      const byOwnClock = (data || []).filter(row => row.contact_id && row.start_time);

      /*
       * ── EVERY UPCOMING MEETING, NOT THE BOOKING'S FIRST HOUR ────────────────
       *
       * The query above finds a booking by its own start time, so a make-up
       * session moved to Dec 10 on a booking made for Nov 26 never appeared,
       * nor did a package's sessions (the container has no hour), nor session
       * two of anything (ClickUp 1gaepaw0wjg). The upcoming unanswered MEETINGS
       * name their bookings too, and each meeting is its own row with its own
       * `eventAt` and `meetingId`.
       *
       * The automation sweep reads these rows to schedule reminders, and since
       * this change it queues one per MEETING (`meetingQueue.ts`), so two
       * sessions of one booking no longer collapse into one reminder.
       * ───────────────────────────────────────────────────────────────────────
       */
      const discovered = await readUnansweredMeetingsBetween(supabaseServer, userId, {
        from: new Date(nowMs).toISOString(),
        limit: 50,
        ascending: true,
      });
      const known = new Set(byOwnClock.map(row => row.id as string));
      const extraIds = [...new Set(discovered.meetings.map(m => m.bookingId))].filter(id => !known.has(id));
      const wanted = new Set(extraIds);
      const extra: typeof byOwnClock = [];
      await quietly('meeting_upcoming', 'bookings found by meeting', async () => {
        for (const ids of chunked(extraIds)) {
          const { data: more, error } = await supabaseServer
            .from('scheduling_bookings')
            .select('id, contact_id, start_time, created_at, status, payment_status, meeting_status, service:scheduling_services(service_name), contact:crm_contacts(first_name, last_name, email)')
            .eq('user_id', userId)
            .eq('status', 'confirmed')
            .is('meeting_status', null)
            .in('id', ids);
          if (error) throw error;
          for (const row of more || []) {
            const id = row.id as string;
            if (!wanted.has(id) || known.has(id) || !row.contact_id) continue;
            /* CONFIRMED ONLY and still unsettled, said again in memory. */
            if (row.status !== 'confirmed') continue;
            if (row.meeting_status !== null && row.meeting_status !== undefined) continue;
            known.add(id);
            extra.push(row);
          }
        }
      });

      const upcoming = [...byOwnClock, ...extra];
      const read = await readMeetingsForBookings(supabaseServer, userId, upcoming.map(row => row.id as string));
      const facts: BookingMeetings = read.ok
        ? read
        : { ok: true, byBooking: groupMeetings(discovered.meetings) };

      /*
       * HOLD the reminder for a booking that has been refunded in full.
       *
       * ───────────────────────────────────────────────────────────────────────
       * A refund taken in the Stripe dashboard leaves the appointment
       * `confirmed`, so this gap still picked it up and the client was sent
       * "see you tomorrow" for a session their money had been returned for.
       *
       * Held, not dropped: `booking_refunded` puts the same booking in front of
       * the owner, and the moment they answer "it is still going ahead" the
       * marker below lets the reminder resume. A refund the owner meant as
       * goodwill therefore costs one decision, not a silently missing reminder.
       *
       * Only FULL refunds reach `payment_status = 'refunded'`; a partial one
       * stays `paid` and is untouched by this.
       * ───────────────────────────────────────────────────────────────────────
       */
      const refunded = upcoming.filter(row => row.payment_status === 'refunded');
      const kept = refunded.length
        ? await keptAfterRefund(userId, refunded.map(row => row.id as string))
        : new Set<string>();

      const items: GapItem[] = upcoming
        .filter(row => row.payment_status !== 'refunded' || kept.has(row.id as string))
        .flatMap(row => {
          const contact = (row as { contact?: { first_name?: string; last_name?: string; email?: string } | null }).contact;
          const service = (row as { service?: { service_name?: string } | null }).service;
          const clock = clockOf(row);
          const series = isSeries(clock, facts);
          /* One row per upcoming unanswered meeting; the booking's own time for
             a booking with no meeting rows (or a failed read), as before. */
          return upcomingUnansweredSlots(clock, facts, nowMs).map(slot => ({
            contactId: row.contact_id as string,
            name: [contact?.first_name, contact?.last_name].filter(Boolean).join(' ').trim()
              || contact?.email
              || 'Someone',
            note: service?.service_name ?? undefined,
            since: (row.created_at as string) ?? slot.start,
            eventAt: slot.start,
            entityId: row.id as string,
            meetingId: slot.meetingId ?? undefined,
            sessionNumber: series && typeof slot.sessionNumber === 'number' ? slot.sessionNumber : undefined,
            bookedAt: str(row.created_at),
          }));
        })
        /* Soonest first, as the query ordered them: the sweep reads the first
           few, and the nearest appointment is the one a reminder is due for. */
        .sort((a, b) => Date.parse(a.eventAt) - Date.parse(b.eventAt))
        .slice(0, 50);

      /* Whether it is ready: reminders already sent, and the intake form. */
      await quietly('meeting_upcoming', 'reminders and intake', async () => {
        const rows = await bookingRows(
          userId,
          items.map(i => i.entityId).filter(Boolean) as string[],
          'id, reminder_24hr_sent, reminder_2hr_sent, intake_sent_at, intake_completed_at'
        );
        for (const item of items) {
          const row = item.entityId ? rows.get(item.entityId) : undefined;
          if (!row) continue;
          item.reminderDayBeforeSent = row.reminder_24hr_sent === true;
          item.reminderHoursBeforeSent = row.reminder_2hr_sent === true;
          item.intakeSentAt = str(row.intake_sent_at);
          item.intakeReturnedAt = str(row.intake_completed_at);
        }
      });
      /* And whether it is paid. */
      await addBookingPaid(userId, items, item => item.entityId);
      return items;
    }),
};

/**
 * A booking the client cancelled, and what the owner still has to do about it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO KINDS OF ROW, ONE GAP.
 *
 * Money held — the client paid and is not getting the appointment, so it is
 * owed back. Nothing held — nobody paid, but an hour just came free and could
 * still be sold to somebody else.
 *
 * They expire differently, and that difference matters. A debt does not stop
 * mattering because a week passed, so a row with money on it stays until the
 * refund happens. An empty slot stops mattering the moment it has been and
 * gone, so a row without money drops off once the appointment time passes — a
 * card still asking about last Tuesday is noise, and noise is what teaches an
 * owner to stop reading the card.
 *
 * WHY IT IS HERE AT ALL. A client cancellation used to reach the owner through
 * one email that never mentioned money and can be switched off, or a daily
 * briefing that covers a single day and has never sent. A booking cancelled
 * three weeks ahead reached them through nothing.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/**
 * ─────────────────────────────────────────────────────────────────────────────
 * A CLIENT ASKED FOR THEIR MONEY BACK, AND IS WAITING FOR AN ANSWER.
 *
 * Distinct from `booking_cancelled`, which is the owner noticing a cancelled
 * slot and deciding what to do about the money. This is the other direction:
 * the client went to the portal, named a booking, named an amount, chose a
 * reason and pressed send. Somebody is waiting on a person, and the clock
 * started when they asked.
 *
 * WHY IT IS HERE AT ALL. Submitting writes `refund_requests` and emails the
 * owner, and that is everything. An email is a thing you can miss, filter or
 * read on a phone and forget; it is the same gap `booking_cancelled` exists to
 * close, reached from the client's side. Until this card renders, the only
 * record of a client asking for money is a row nothing reads.
 *
 * IT NEVER MOVES MONEY. The card carries the refund button, which is the
 * owner's own dialog — the same one the Finance page uses, with the same
 * over-refund, currency and idempotency guards behind it. Nothing here, and
 * nothing any automation can reach, returns a payment on its own: see the
 * `movesMoney` refusal in `MutateExecutor`.
 *
 * `amount_requested` is what they ASKED for, never what will be returned. The
 * owner decides that, and the database decides what is possible. The card
 * shows the ask because that is the thing being answered.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const refundRequested: GapDefinition = {
  id: 'refund_requested',
  /* A person asked a person. Nothing else can settle it. */
  blocksOn: 'owner',
  /* Stuck the moment it exists, as `client_reply_waiting` is: the client's
     wait started when they pressed send, not when we noticed. */
  staleAfterHours: 0,
  /* The owner's move, and the existing button for it. */
  action: 'refund',
  find: (userId, now) =>
    safely('refund_requested', async () => {
      const { data } = await supabaseServer
        .from('refund_requests')
        /* `transaction_id` is WHICH CHARGE the client named, and it has to be
           asked for here as well as serialized in the route and typed on the
           card. Left out of this list, the resolver below reads `undefined`
           and silently produces no chosen payment at all — which is exactly
           what happened: the card showed "$40 back" over a booking with two
           $40 charges, and the one-click button stayed hidden. */
        .select('id, contact_id, booking_id, amount_requested, currency, reason, note, created_at, source, source_thread_id, recommendation, recommended_amount, reasoning, client_message_draft, assessed_at, transaction_id')
        .eq('user_id', userId)
        /*
         * ─────────────────────────────────────────────────────────────────────
         * THIS IS THE ONE READER THAT DELIBERATELY DOES NOT MEAN
         * `OPEN_REFUND_REQUEST_STATUSES`.
         *
         * "Open" and "ready for the owner" are different questions, and that
         * only became true when the refund agent arrived.
         *
         *   open              the client is still waiting, so do not let them
         *                     ask twice and do not offer that booking again.
         *                     The unique index and the portal both need this,
         *                     and `submitted` belongs in it.
         *   ready for a card  somebody has worked out what to recommend.
         *                     `submitted` does NOT belong in it: a card raised
         *                     the instant the form is sent interrupts the owner
         *                     with a question nothing has thought about yet,
         *                     and shows an empty recommendation panel. That was
         *                     the behaviour this exists to stop.
         *
         * So the gap waits for `awaiting_owner`, which is the agent saying it
         * is done — whether it recommends a refund, a decline, or that the
         * owner must look themselves.
         *
         * THE SAFETY NET, AND WHY IT IS NOT A SECOND SPELLING OF "OPEN":
         * nothing may make a client's request invisible. If the agent is paused,
         * broken, or out of credits, a `submitted` row would sit unseen for
         * ever. So one that has waited longer than a day is shown anyway, with
         * no recommendation — late and bare beats lost. A day is chosen because
         * the agent runs daily: anything older means it did not run, not that
         * it has not got to it yet.
         * ─────────────────────────────────────────────────────────────────────
         */
        .or(
          `status.eq.awaiting_owner,and(status.eq.submitted,created_at.lt.${hoursAgo(now, 24)})`
        )
        .order('created_at', { ascending: true })
        .limit(50);

      const rows = (data || []).filter(r => r.contact_id);
      if (rows.length === 0) return [];

      const contactIds = [...new Set(rows.map(r => r.contact_id as string))];
      const bookingIds = [...new Set(rows.map(r => r.booking_id).filter(Boolean) as string[])];

      /*
       * `email` and `created_at` alongside the name, because the card reaches
       * the person and dates the relationship: a mailto for the owner who
       * wants to write outside the box, and "client since" so a refund asked
       * by somebody who arrived this morning reads differently from one asked
       * by a client of two years. Both ride on the select already here.
       */
      const { data: people } = await supabaseServer
        .from('crm_contacts')
        .select('id, first_name, last_name, email, created_at')
        .eq('user_id', userId)
        .in('id', contactIds);

      const named = new Map((people || []).map(p => [p.id as string, personName(p)]));
      const emailFor = new Map((people || []).map(p => [p.id as string, str(p.email)]));
      const sinceFor = new Map((people || []).map(p => [p.id as string, str(p.created_at)]));

      /*
       * ─────────────────────────────────────────────────────────────────────
       * HOW OFTEN THIS PERSON HAS ASKED BEFORE, and how much they have booked.
       *
       * The one question a refund history has to answer ON A CARD is whether
       * this is a pattern. A count answers it; the list belongs on a page, and
       * a list here pushed the decision another screen down.
       *
       * Counted from `payment_transactions`, not from `refund_requests`: a
       * request that was declined is not a refund, and money returned outside
       * this card — the Finance page, the drawer — is. `refunded_amount > 0`
       * is the same test the money list uses for "something came back".
       *
       * Fails soft: an unreadable count must not cost the owner the card, and
       * the line simply does not render rather than claiming a confident zero.
       * ─────────────────────────────────────────────────────────────────────
       */
      const refundsBeforeFor = new Map<string, number>();
      const bookingsWithYouFor = new Map<string, number>();
      try {
        const [returned, theirBookings] = await Promise.all([
          supabaseServer
            .from('payment_transactions')
            .select('contact_id')
            .eq('user_id', userId)
            .in('contact_id', contactIds)
            .gt('refunded_amount', 0),
          supabaseServer
            .from('scheduling_bookings')
            .select('contact_id')
            .eq('user_id', userId)
            .in('contact_id', contactIds),
        ]);

        for (const cid of contactIds) {
          refundsBeforeFor.set(
            cid,
            (returned.data || []).filter(r => r.contact_id === cid).length
          );
          bookingsWithYouFor.set(
            cid,
            (theirBookings.data || []).filter(r => r.contact_id === cid).length
          );
        }
      } catch {
        /* Left empty on purpose: the card renders without the history line. */
      }

      /*
       * What they booked, so the card can say which thing this is about.
       *
       * `service_name` lives on `scheduling_services`, NOT on the booking —
       * naming it on the booking makes PostgREST reject the WHOLE select and
       * return nothing, silently, which is how this same query lost its titles
       * once already (see `refundableBookings.ts`).
       */
      const titleFor = new Map<string, string>();
      /*
       * ───────────────────────────────────────────────────────────────────────
       * AND WHAT THE DIARY SAYS HAPPENED, which is what the owner is missing.
       *
       * A card that shows only the ask makes them go and find the booking
       * before they can answer — and the single fact that usually decides it
       * is whether the session was marked as having taken place. A client
       * choosing "did not attend" against a booking marked `held` is the whole
       * decision, and it was nowhere on the card.
       *
       * ONE STRING LITERAL, never concatenated: the select is parsed at the
       * type level and a `+` turns every row into `GenericStringError`.
       * ───────────────────────────────────────────────────────────────────────
       */
      const outcomeFor = new Map<string, { outcome: string | null; when: string | null }>();
      /** What was bought and when it was bought, per booking. */
      const shapeFor = new Map<
        string,
        { minutes: number | null; price: number | null; bookedAt: string | null }
      >();
      if (bookingIds.length > 0) {
        /* `created_at`, and the service's own shape, because the card states
           what was bought and when it was bought: an hour at $50 booked four
           days before the session reads differently from one booked in March.
           ONE STRING LITERAL still — see the note above. */
        const { data: bookings } = await supabaseServer
          .from('scheduling_bookings')
          .select('id, start_time, created_at, status, meeting_status, service:scheduling_services(service_name, duration_minutes, price, currency)')
          .eq('user_id', userId)
          .in('id', bookingIds);

        for (const b of bookings || []) {
          const row = b as Record<string, unknown>;
          const service = row.service;
          const svc = (Array.isArray(service) ? service[0] : service) as
            | Record<string, unknown>
            | undefined;
          const name = svc?.service_name;
          if (name) titleFor.set(row.id as string, String(name));

          /* What was bought, and when it was bought. Both are facts about the
             BOOKING rather than about the money, so they live beside the
             title rather than in `moneyFor`. */
          shapeFor.set(row.id as string, {
            minutes: typeof svc?.duration_minutes === 'number' ? svc.duration_minutes : null,
            price: typeof svc?.price === 'number' ? svc.price : null,
            bookedAt: typeof row.created_at === 'string' ? row.created_at : null,
          });

          /*
           * A CANCELLED BOOKING OUTRANKS ITS MEETING STATUS. A session marked
           * `held` and then cancelled is cancelled; showing "took place" there
           * would be the card arguing with the diary.
           */
          const cancelled = row.status === 'cancelled';
          const meeting = typeof row.meeting_status === 'string' ? row.meeting_status : null;
          outcomeFor.set(row.id as string, {
            outcome: cancelled ? 'cancelled' : meeting,
            when: typeof row.start_time === 'string' ? row.start_time : null,
          });
        }
      }

      /*
       * ─────────────────────────────────────────────────────────────────────
       * WHAT THE BUTTON IS ALLOWED TO BE, from the one function that knows.
       *
       * The card offers a one-click refund, and three things decide whether it
       * may: how much is really left (never what the client asked for),
       * whether the money can go back through the processor or must be
       * returned by hand, and whether more than one payment sits behind the
       * booking — in which case WHICH payment to refund is a decision, and the
       * dialog is where decisions are made.
       *
       * `refundableBookingsFor` is the same call the client's portal and the
       * owner's dialog make. Asked per CONTACT because that is the query it
       * makes; open refund requests are counted in ones and twos, so this is a
       * couple of lookups, not fifty.
       * ─────────────────────────────────────────────────────────────────────
       */
      /*
       * WHICH MAILBOX, so a link to the original mail opens the right one.
       *
       * Asked once per call and only when something actually came in by mail:
       * a business whose requests all arrive through the portal pays nothing
       * for this. An owner on Microsoft was otherwise sent to Gmail — a
       * mailbox they may not have, to read a message that was never there.
       */
      let mailProvider: string | null = null;
      if (rows.some(r => r.source_thread_id)) {
        try {
          const { pluginConnectionRepository } = await import(
            '@/lib/repositories/PluginConnectionRepository'
          );
          const { data: connections } = await pluginConnectionRepository.findActiveByUser(userId);
          /* `plugin_key ?? plugin_name`, the same pair `automationApplies`
             reads: rows disagree on which one carries the key. */
          const keyOf = (c: unknown) =>
            String(
              (c as { plugin_key?: string; plugin_name?: string }).plugin_key ??
                (c as { plugin_name?: string }).plugin_name ??
                ''
            );
          const mailbox = (connections || []).find(c =>
            ['google-mail', 'outlook'].includes(keyOf(c))
          );
          mailProvider = mailbox ? keyOf(mailbox) : null;
        } catch {
          /* The link falls back to Gmail, which is where every thread recorded
             before both mailboxes were supported came from. */
        }
      }

      const moneyFor = new Map<
        string,
        {
          refundable: number;
          viaProcessor: boolean;
          payments: number;
          paid: number;
          paidAt: string | null;
          method: string | null;
          /* Each payment behind the booking, so the one the client NAMED can
             be found by id. See `refundChosen*` on the card item. */
          rows: Array<{
            transactionId: string;
            refundable: number;
            invoiceNumber: string | null;
            method: string | null;
            paidAt: string | null;
            viaProcessor: boolean;
          }>;
        }
      >();
      try {
        const { refundableBookingsFor } = await import('@/lib/payments/refundableBookings');
        for (const cid of contactIds) {
          /* `includeSettled` because this card EXPLAINS a request rather than
             offering a refund: a booking already returned in full still has to
             say what was paid, when, and that nothing is left. Without it the
             two money tiles and "the whole amount they paid" disappeared from
             the card the moment the owner acted. */
          const list = await refundableBookingsFor({
            userId,
            contactId: cid,
            includeSettled: true,
          });
          for (const b of list) {
            moneyFor.set(b.bookingId, {
              refundable: b.refundable,
              viaProcessor: b.viaProcessor,
              payments: b.payments,
              /* ALREADY FETCHED, and previously thrown away. The card has to
                 say what was actually paid and when, or "refund $50" is a
                 figure with nothing behind it. One call, four facts. */
              paid: b.paid,
              paidAt: b.paidAt,
              /* Card or cash: the card says it beside the amount, because it
                 decides whether the money goes back in a click or by hand. */
              method: b.method,
              rows: b.paymentRows ?? [],
            });
          }
        }
      } catch {
        /* The card still renders without it — it simply offers no one-click
           button, which is the safe way to be wrong about money. */
      }

      /* One card per REQUEST, not per person: each names its own booking and
         its own amount, and collapsing two would have to drop one of them. */
      return rows.map(r => ({
        contactId: r.contact_id as string,
        name: named.get(r.contact_id as string) ?? '',
        /* Which booking, in the words the client would use for it. */
        /* `?? ''` because `booking_id` is nullable — a request can exist with
           no booking, and the agent is told to say so rather than hide it. An
           empty key simply misses, which is the intended "no title". */
        subject: titleFor.get(str(r.booking_id) ?? '') || undefined,
        /*
         * Why, in the same words the owner's own refund dialog uses.
         *
         * The KEY, not the stored code: `service_not_delivered` on a card is
         * the database talking to the owner in its own voice. These keys are
         * already written for all three languages because the refund dialog
         * renders them (`payments.refund.reason.*`), so the card and the
         * dialog say the same thing about the same request.
         */
        noteKey: str(r.reason) ? `payments.refund.reason.${str(r.reason)}` : undefined,
        /* And anything they added, in their own words. The only part of this
           card that is the CLIENT speaking. */
        /*
         * `?? ''` IS LOAD-BEARING, NOT DEFENSIVE NOISE.
         *
         * `str` returns `string | undefined` and the form does not require a
         * note, so `r.note` is null for anyone who just picked a reason. On
         * `undefined` this `.replace` throws — and `safely` swallows the throw,
         * so the gap returns NOTHING. One client who did not type a sentence
         * would hide every refund card the owner has, with no error anywhere.
         */
        quote: (str(r.note) ?? '').replace(/\s*\r?\n\s*/g, ' ').trim() || undefined,
        /* What they asked for. The button reads this to know there is money. */
        value: Number(r.amount_requested) || undefined,
        currency: str(r.currency) || undefined,
        bookingId: str(r.booking_id) || undefined,
        /*
         * WHAT THE REFUND BUTTON OPENS ON, which is the BOOKING.
         *
         * `act()` passes `entityId` to the refund dialog as its booking id.
         * This field held the request's id for one afternoon, which aimed the
         * owner's refund at a booking that does not exist. The request's own
         * id lives in `requestId`, beside it, where declining can find it.
         */
        entityId: str(r.booking_id) || undefined,
        requestId: r.id as string,
        /*
         * What the agent concluded, where it has. Undefined rather than null
         * so the card's `&&` reads naturally, and absent entirely on a request
         * nothing has looked at — which the card renders cold.
         */
        /*
         * NEVER MORE THAN THE CLIENT ASKED FOR. The one-click button refunds
         * this figure, so an agent that recommends the whole payment on a
         * partial request ($25 asked, $50 recommended — eomer3, 2026-11-26)
         * would return money nobody asked for. The prompt now says so too;
         * this is the line that holds when a model does not listen. A goodwill
         * refund above the ask stays the owner's, through "a different amount".
         * When the cap bites, the label follows it: "in full" over a part
         * amount would contradict the button beside it.
         */
        ...(() => {
          const asked = Number(r.amount_requested) || undefined;
          const recommended =
            typeof r.recommended_amount === 'number' ? r.recommended_amount : undefined;
          const capped =
            typeof recommended === 'number' && typeof asked === 'number' && recommended > asked;
          const recommendation =
            (str(r.recommendation) as
              | 'refund_full'
              | 'refund_partial'
              | 'decline'
              | 'needs_owner') || undefined;
          return {
            refundRecommendation:
              capped && recommendation === 'refund_full' ? 'refund_partial' as const : recommendation,
            refundRecommendedAmount: capped ? asked : recommended,
          };
        })(),
        refundReasoning: str(r.reasoning) || undefined,
        /*
         * The reply the agent drafted FOR THE CLIENT, which the card seeds its
         * reply box with.
         *
         * The agent has been writing this into `refund_requests` since it
         * shipped and nothing read it, so every owner met an empty box under a
         * recommendation that had already worked out what to say. The same
         * silent drop this file's siblings warn about: a field nobody names
         * does not travel.
         */
        refundClientDraft: str(r.client_message_draft) || undefined,
        /*
         * WHAT THE DIARY SAYS, so the owner never has to go and look.
         *
         * A KEY, not a sentence: gaps carry keys. `held`, `no_show`,
         * `cancelled`, or absent where nobody marked it either way — and
         * absent is meaningful, so the card can say "nobody marked it" rather
         * than implying it did not happen.
         */
        bookingOutcomeKey: (() => {
          const o = outcomeFor.get(str(r.booking_id) ?? '')?.outcome;
          return o ? `gaps.refund.outcome.${o}` : undefined;
        })(),
        /* When it was, raw ISO — the card formats it in the reader's locale. */
        bookingWhen: outcomeFor.get(str(r.booking_id) ?? '')?.when ?? undefined,
        /*
         * THE DISAGREEMENT, worked out here rather than in the card.
         *
         * The client chose "did not attend" and the business marked the
         * session as having taken place. That contradiction is usually the
         * decision, and a card that shows both facts quietly side by side
         * still leaves the owner to spot it.
         */
        /* The ceiling, and never the ask: a client may ask for less than they
           paid, and the owner can return more as goodwill. */
        refundableAmount: moneyFor.get(str(r.booking_id) ?? '')?.refundable,
        /* False means the money must be returned by hand and the platform
           only records it — a different button, and a different promise. */
        refundViaProcessor: moneyFor.get(str(r.booking_id) ?? '')?.viaProcessor,
        /*
         * WHAT WAS ACTUALLY PAID, and when, and what for. The card offers to
         * return money; the owner should not have to open the booking to find
         * out what money there is. All of it rides on lookups this gap was
         * already making — see `moneyFor` and `shapeFor`.
         */
        paidAmount: moneyFor.get(str(r.booking_id) ?? '')?.paid,
        paidAt: moneyFor.get(str(r.booking_id) ?? '')?.paidAt ?? undefined,
        paidMethod: moneyFor.get(str(r.booking_id) ?? '')?.method ?? undefined,
        bookedAt: shapeFor.get(str(r.booking_id) ?? '')?.bookedAt ?? undefined,
        serviceMinutes: shapeFor.get(str(r.booking_id) ?? '')?.minutes ?? undefined,
        servicePrice: shapeFor.get(str(r.booking_id) ?? '')?.price ?? undefined,
        /* Who you are answering, in one line rather than a section. */
        contactEmail: emailFor.get(r.contact_id as string) ?? undefined,
        clientSince: sinceFor.get(r.contact_id as string) ?? undefined,
        refundsBefore: refundsBeforeFor.get(r.contact_id as string),
        bookingsWithYou: bookingsWithYouFor.get(r.contact_id as string),
        /* More than one payment behind the booking: no one-click. */
        refundPaymentsCount: moneyFor.get(str(r.booking_id) ?? '')?.payments,
        /*
         * ─────────────────────────────────────────────────────────────────────
         * THE PAYMENT THE CLIENT NAMED, WHERE THEY NAMED ONE.
         *
         * A booking paid in stages has several charges and a refund comes out
         * of ONE of them. Until the portal let the client say which, the owner
         * had to telephone and ask — and the card could not say either, so it
         * read "Tal wants $40 back" about a booking holding two $40 payments
         * with no clue which $40 was meant.
         *
         * `transaction_id` on the request is the client's own answer, written
         * at submission. Resolved against the booking's payments here rather
         * than sent raw, so the card can NAME it ("INV-00009, paid 24 Nov")
         * instead of printing an id at somebody, and so a stale id that no
         * longer matches a refundable payment simply falls away.
         *
         * All four fields or none: a card that knows the invoice but not the
         * amount would describe half a payment.
         * ─────────────────────────────────────────────────────────────────────
         */
        ...(() => {
          const chosenId = str(r.transaction_id);
          if (!chosenId) return {};
          const row = moneyFor
            .get(str(r.booking_id) ?? '')
            ?.rows.find(p => p.transactionId === chosenId);
          if (!row) return {};
          return {
            /* The dialog opens on this one rather than asking again. */
            refundChosenTransactionId: row.transactionId,
            refundChosenInvoice: row.invoiceNumber ?? undefined,
            /* THAT payment's remainder, which is the real ceiling once one is
               named — not the booking's total. */
            refundChosenAmount: row.refundable,
            refundChosenPaidAt: row.paidAt ?? undefined,
            refundChosenMethod: row.method ?? undefined,
          };
        })(),
        bookingContradicts:
          str(r.reason) === 'no_show' &&
          outcomeFor.get(str(r.booking_id) ?? '')?.outcome === 'held'
            ? true
            : undefined,
        since: r.created_at as string,
        /* Where it came from, said in the reader's own language. Read off the
           row rather than assumed: the email path writes `email` here, and
           assuming `portal_form` would be right today and quietly wrong then. */
        contextKey: `gap.refund_requested.via.${str(r.source) || 'portal_form'}`,
        /*
         * THE MAIL IT CAME IN, where it came in one.
         *
         * A request the receptionist read out of the mailbox has a thread
         * behind it, and that thread is the only place the client's actual
         * words in full exist — the card carries a quote. Carried as its OWN
         * field rather than as `threadId`, which decides where a reply is
         * sent: changing that for every refund is a different decision from
         * offering a door to the mail.
         */
        sourceThreadId: str(r.source_thread_id) ?? undefined,
        /* And which mailbox it is in. See `mailProvider` above. */
        sourceThreadProvider: mailProvider ?? undefined,
      }));
    }),
};

const bookingCancelled: GapDefinition = {
  id: 'booking_cancelled',
  // The owner's move: refund it, or refill the hour. The client has done theirs.
  blocksOn: 'owner',
  staleAfterHours: 0,
  /*
   * Refunding is the action when money is held. `find` cannot vary the action
   * per row — it belongs to the gap — so the card reads `value` to decide which
   * button a row gets, and this is the one that matters: money moving back is
   * the consequential half.
   */
  action: 'refund',
  find: (userId, now) =>
    safely('booking_cancelled', async () => {
      const { data } = await supabaseServer
        .from('scheduling_bookings')
        .select('id, contact_id, start_time, updated_at, created_at, cancellation_reason, cancelled_by, cancel_reason, cancel_note, meeting_status, service:scheduling_services(service_name), contact:crm_contacts(first_name, last_name, email)')
        .eq('user_id', userId)
        .eq('status', 'cancelled')
        /*
         * Cancelled BY THE CLIENT. An owner who cancelled a booking does not
         * need the dashboard telling them they cancelled it — they were there.
         *
         * NOT a query filter any more. `cancelled_by` (20260928c) is the
         * authority, and rows cancelled before that column existed carry only
         * the English prefix in the prose — so the test is "the column, or the
         * prefix where the column is null", which PostgREST cannot express as
         * one filter.
         *
         * Either alone silently drops half the rows: the column alone loses
         * every pre-migration cancellation, and the prefix alone will lose
         * every future one the moment that prose stops being written. Applied
         * in `byClient` below, over a set the status filter has already made
         * small.
         */
        .order('updated_at', { ascending: false })
        .limit(CANCELLED_SCAN_LIMIT);

      /**
       * Who called it off, from the column where there is one.
       *
       * The prefix is the fallback and only the fallback: it is what rows
       * cancelled before `cancelled_by` existed carry instead.
       */
      const byClient = (row: { cancelled_by?: string | null; cancellation_reason?: string | null }) =>
        row.cancelled_by
          ? row.cancelled_by === 'client'
          : (row.cancellation_reason ?? '').startsWith(CLIENT_CANCELLED_PREFIX);

      const rows = (data || []).filter(row => row.contact_id && byClient(row));
      if (rows.length === 0) return [];

      /*
       * The cap is wider here than on the other gaps, and it is said out loud.
       *
       * Every other gap discards nothing after its query: what the database
       * returns is what the owner sees. This one filters afterwards — a row
       * with no money on it is dropped once its slot has passed — and the money
       * lives in a different table, so it cannot be part of the query above.
       *
       * Which means a narrow window is not merely "fewer rows": fifty recent
       * cancellations that nobody paid for would fill the window, all be
       * discarded, and hide an older one still holding somebody's money. A
       * silent nothing, on the one gap that is about a debt. Hence the wider
       * cap, and a warning rather than a quiet truncation if it is ever hit.
       */
      if (rows.length >= CANCELLED_SCAN_LIMIT) {
        logger.warn(
          { userId, limit: CANCELLED_SCAN_LIMIT },
          'Cancelled-booking scan hit its cap; an older unrefunded booking may not be listed'
        );
      }

      /*
       * What is still held on each, from the PAYMENTS.
       *
       * ───────────────────────────────────────────────────────────────────────
       * Two queries rather than one per booking, and read off
       * `payment_transactions` rather than the invoices.
       *
       * Invoices alone miss the commonest online sale: a client paying through
       * the booking widget or a landing page produces a transaction carrying
       * `booking_id` and NO invoice at all. An invoice-derived sum called those
       * bookings unpaid — so the row offered "send a booking link" over money
       * the business was still holding, and then aged off the card once the
       * slot had passed, taking the debt with it.
       *
       * `booking.payment_status` is no better: the delete guard in
       * `BookingLifecycleService` documents it as not updated by every refund
       * path. The payments are what every refund path does update.
       * ───────────────────────────────────────────────────────────────────────
       */
      const bookingIds = rows.map(r => r.id as string);

      const invoicePages = await Promise.all(
        chunked(bookingIds).map(async ids => {
          const { data } = await supabaseServer
            .from('payment_invoices')
            .select('id, booking_id')
            .eq('user_id', userId)
            .in('booking_id', ids);
          return data || [];
        })
      );

      // Which booking each invoice belongs to, so a payment tied to an invoice
      // can be credited to the right one.
      const bookingByInvoice = new Map<string, string>();
      for (const invoice of invoicePages.flat()) {
        bookingByInvoice.set(invoice.id as string, invoice.booking_id as string);
      }

      /*
       * Settled payments, reached either way. `booking_id` and `invoice_id` are
       * separate columns and PostgREST cannot express "or" across two in-lists,
       * so both are asked for and merged — the same shape
       * `findSettledForBooking` uses for one booking.
       */
      const invoiceIds = [...bookingByInvoice.keys()];
      const settled = await Promise.all([
        ...chunked(bookingIds).map(ids => settledPayments(userId, 'booking_id', ids)),
        ...chunked(invoiceIds).map(ids => settledPayments(userId, 'invoice_id', ids)),
      ]);

      // Merged by id: a payment carrying BOTH columns comes back from the
      // booking query AND the invoice one, and counted twice it would report
      // double the money on the button that hands it back.
      const payments = new Map<string, Record<string, unknown>>();
      for (const row of settled.flat()) {
        payments.set(row.id as string, row);
      }

      const heldByBooking = new Map<
        string,
        { amount: number; currency?: string; paidAt?: string; method?: string }
      >();
      for (const payment of payments.values()) {
        const bookingId =
          (payment.booking_id as string) ||
          bookingByInvoice.get(payment.invoice_id as string) ||
          '';
        if (!bookingId) continue;

        const net = (Number(payment.amount) || 0) - (Number(payment.refunded_amount) || 0);
        if (net <= 0) continue;

        const current = heldByBooking.get(bookingId);
        /* HOW and WHEN the held money arrived, from the newest payment. */
        const paidAt = str(payment.paid_at) ?? str(payment.created_at);
        const isNewer =
          paidAt && (!current?.paidAt || Date.parse(paidAt) > Date.parse(current.paidAt));
        heldByBooking.set(bookingId, {
          amount: (current?.amount ?? 0) + net,
          currency: current?.currency ?? (str(payment.currency) || undefined),
          paidAt: isNewer ? paidAt : current?.paidAt,
          method: isNewer ? str(payment.payment_method) : current?.method,
        });
      }

      /*
       * Which of these is a plan STILL CHARGING the client?
       *
       * ───────────────────────────────────────────────────────────────────────
       * The most serious row this gap can produce, and the one least visible
       * without it: the appointment is off, and the client's card is debited
       * again next period regardless. Cancelling deliberately does not stop a
       * payment plan — that is the owner's decision — which is precisely why
       * they have to be told it is still running.
       *
       * Live is the complement of `PLAN_STOPPED_STATUSES`, derived rather than
       * retyped so it cannot drift from what `cancelPlan` treats as finished.
       * ───────────────────────────────────────────────────────────────────────
       */
      const livePlanBookings = new Set<string>();
      const planPages = await Promise.all(
        chunked(bookingIds).map(async ids => {
          const { data } = await supabaseServer
            .from('payment_plan_subscriptions')
            .select('booking_id, status')
            .eq('user_id', userId)
            .in('booking_id', ids)
            .not('status', 'in', `(${PLAN_STOPPED_STATUSES.join(',')})`);
          return data || [];
        })
      );
      for (const plan of planPages.flat()) {
        if (plan.booking_id) livePlanBookings.add(plan.booking_id as string);
      }

      const nowMs = new Date(now).getTime();

      /*
       * ───────────────────────────────────────────────────────────────────────
       * THE CLIENTS WHO ALREADY CAME BACK.
       *
       * The cancellation email the client receives carries a booking button —
       * `offerRebooking` is not suppressed on the path a client cancels
       * through, so `resolveBookingUrl` fills it in and the template draws
       * "choose another time". A good share of them use it.
       *
       * Nothing here noticed. The row filtered on `status = 'cancelled'` and
       * who cancelled it, and neither of those changes when the same client
       * books again — so a client who cancelled Tuesday, pressed the button,
       * and sits in the diary for Thursday still left the owner a row saying
       * "send booking link". The task had resolved itself and went on asking.
       *
       * Any FUTURE booking counts, not only one made after the cancellation.
       * A client with an hour still ahead of them does not need a link, and
       * which of their bookings came first is not the question the row asks.
       *
       * Only the empty-slot case is dropped. Money held and a plan still
       * charging are decided below and are untouched by this: being back in
       * the diary does not return a deposit or stop a debit.
       * ───────────────────────────────────────────────────────────────────────
       */
      /*
       * THE DECISION, WHERE ONE HAS BEEN MADE.
       *
       * Checked before anything else below because it outranks everything: an
       * owner who has answered the question is not asked it again, whatever
       * the money, the plan or the diary say.
       */
      const answered = await keptThePayment(
        userId,
        rows.map(row => row.id as string)
      );

      /* The meetings of the cancelled bookings themselves, for the freed-hour
         test below. Never throws; a failed read is the old behaviour. */
      const cancelledFacts = await readMeetingsForBookings(supabaseServer, userId, bookingIds);

      const rebooked = new Set<string>();
      /* A row this gap is reporting on can never be its own answer. Held
         separately from the status test below because it is a different
         claim: that one excludes dead appointments, this one excludes the
         very bookings being asked about. */
      const cancelledIds = new Set(rows.map(row => row.id as string));
      const cancelledContactIds = [
        ...new Set(rows.map(row => row.contact_id as string).filter(Boolean)),
      ];
      for (const ids of chunked(cancelledContactIds)) {
        const { data: upcoming } = await supabaseServer
          .from('scheduling_bookings')
          .select('id, contact_id, status, start_time, meeting_status')
          .eq('user_id', userId)
          .in('contact_id', ids);
        /*
         * "An hour ahead of them" is a MEETING still ahead (ClickUp 1gaepaw0wjg).
         * A package container has no `start_time`, and a booking made for last
         * month can hold a make-up next week; read off the booking's own clock
         * both looked like nothing booked, and the owner was told to send a
         * link to a client already in the diary. No meeting rows, or a failed
         * read: the booking's own time, exactly as the test below always read.
         */
        const otherFacts = await readMeetingsForBookings(
          supabaseServer,
          userId,
          (upcoming || [])
            .filter(row => !cancelledIds.has(row.id as string))
            .map(row => row.id as string)
        );
        for (const row of upcoming || []) {
          const meetings = meetingsToJudge(clockOf(row), otherFacts);
          if (meetings) {
            const contactId = row.contact_id as string | null;
            if (!contactId || cancelledIds.has(row.id as string)) continue;
            const status = row.status as string | null;
            if (status === 'cancelled' || status === 'no_show') continue;
            if (nextUpcomingSlot(clockOf(row), otherFacts, nowMs)) rebooked.add(contactId);
            continue;
          }
          /*
           * The three conditions are applied HERE rather than as PostgREST
           * filters, and deliberately.
           *
           * A dead appointment is not a client coming back, so cancelled and
           * missed rows are excluded — and without that the cancelled rows
           * this gap is built from would answer their own question and
           * suppress every one of themselves. The hour must also be ahead:
           * one that has already passed refills nothing.
           *
           * In memory because the predicate is small, the row set is already
           * bounded by the contacts above, and a filter that silently fails
           * server-side here would not error — it would quietly mark every
           * client as back and empty the gap. This way the rule is visible
           * and testable.
           */
          const contactId = row.contact_id as string | null;
          if (!contactId) continue;
          if (cancelledIds.has(row.id as string)) continue;
          const status = row.status as string | null;
          if (status === 'cancelled' || status === 'no_show') continue;
          const starts = row.start_time ? new Date(row.start_time as string).getTime() : NaN;
          if (!Number.isFinite(starts) || starts <= nowMs) continue;
          rebooked.add(contactId);
        }
      }

      return rows
        .filter(row => {
          /* Answered. See `keptThePayment` — nothing below can reopen it. */
          if (answered.has(row.id as string)) return false;
          const held = heldByBooking.get(row.id as string);
          /*
           * A plan still charging NEVER ages off. The slot being gone does not
           * make the debits stop, and a row that expired would hide the one
           * situation here that is still costing the client money.
           */
          if (livePlanBookings.has(row.id as string)) return true;
          // Money owed stays until it is given back. An empty slot only matters
          // while there is still time to fill it.
          if (held) return true;
          /* They have an hour ahead of them already — see `rebooked` above.
             Nothing to send, and the slot question answered itself. */
          if (rebooked.has(row.contact_id as string)) return false;
          /*
           * Still inside the client's own window to come back. See
           * `REBOOK_GRACE_MS`: asking now would duplicate the email that went
           * out when they cancelled.
           *
           * An unreadable timestamp shows the row rather than hiding it. A
           * task the owner sees a few hours early is a smaller failure than
           * one they never see, and this is the half of the gap where nobody
           * else is watching the client.
           */
          const cancelledAt = Date.parse(
            (row.updated_at as string) || (row.created_at as string) || ''
          );
          if (Number.isFinite(cancelledAt) && nowMs - cancelledAt < REBOOK_GRACE_MS) return false;
          /*
           * The FREED hour is a meeting the cancellation called off (or one it
           * left unanswered), not the booking's first hour (ClickUp
           * 1gaepaw0wjg). A make-up moved to next week and then cancelled
           * freed next week; a package freed every session still to come. Any
           * of them still ahead keeps the row. Legacy and failed reads: the
           * booking's own time, as before.
           */
          const meetings = meetingsToJudge(clockOf(row), cancelledFacts);
          if (meetings) {
            return liveMeetings(meetings).some(
              meeting =>
                (meeting.status === 'cancelled' || meeting.status === null) &&
                Date.parse(meeting.start) > nowMs
            );
          }
          return row.start_time ? new Date(row.start_time as string).getTime() > nowMs : false;
        })
        .map(row => {
          const held = heldByBooking.get(row.id as string);
          // PostgREST hands an embedded row back as an object here and as a
          // one-element array elsewhere; the other definitions in this file
          // already unwrap both, so this one does too.
          const service = (Array.isArray(row.service) ? row.service[0] : row.service) as { service_name?: string } | undefined;
          const contact = ((Array.isArray(row.contact) ? row.contact[0] : row.contact) || {}) as { first_name?: string; last_name?: string; email?: string };
          return {
            contactId: row.contact_id as string,
            name: personName(contact),
            note: str(service?.service_name),
            since: (row.updated_at as string) || (row.created_at as string),
            entityId: row.id as string,
            /* The row IS a booking — this reads `scheduling_bookings`. The id was
               already in hand and simply never put on the item, so the card had
               nothing to open. */
            bookingId: row.id as string,
            /* WHO called it off. The row offers a refund button and never said
               whether the client dropped out or the owner did, which is the first
               thing that decides what to do about it. Already selected; it was
               simply never passed on. `system` is left without a line: an
               automation cancelling is not a story about either party. */
            contextKey:
              row.cancelled_by === 'client'
                ? 'gaps.context.cancelled_by_client'
                : row.cancelled_by === 'owner'
                  ? 'gaps.context.cancelled_by_owner'
                  : undefined,
            value: held?.amount,
            currency: held?.currency,
            planLive: livePlanBookings.has(row.id as string) || undefined,
            /* Pass 2: how it was paid, why it was called off, and whether the
               meeting had already happened. Each absent where unknown. */
            paidAt: held?.paidAt,
            paidMethod: held?.method,
            bookedAt: str(row.created_at),
            cancelReasonKey: str(row.cancel_reason) ? `cancel.reason.${row.cancel_reason}` : undefined,
            cancelNote:
              str(row.cancel_note) ??
              (str(row.cancellation_reason)?.startsWith(CLIENT_CANCELLED_PREFIX)
                ? str(str(row.cancellation_reason)?.slice(CLIENT_CANCELLED_PREFIX.length).replace(/^:\s*/, ''))
                : undefined),
            heldFirst: row.meeting_status === 'held' || undefined,
          };
        });
    }),
};

/**
 * Refunded in full, and still in the diary.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The state a Stripe-dashboard refund leaves behind. The money side lands
 * correctly — the ledger, the invoice and `payment_status` all end up right, by
 * webhook and by trigger — and the appointment carries on as though nothing
 * happened: still `confirmed`, still in the calendar, still due a "see you
 * tomorrow" to a client whose money went back.
 *
 * NEVER RESOLVED AUTOMATICALLY. A refund is not a cancellation: money goes back
 * as goodwill while the session still happens, or a deposit is returned while
 * the job continues on new terms. Cancelling on the owner's behalf would delete
 * a real appointment from a real diary, so the row asks instead — cancel it, or
 * keep it — and the client's reminder is held until they answer.
 *
 * `payment_status = 'refunded'` is written only on a FULL refund (a partial one
 * stays `paid`, deliberately), so this needs no money query of its own.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const bookingRefunded: GapDefinition = {
  id: 'booking_refunded',
  blocksOn: 'owner',
  staleAfterHours: 0,
  // The likelier of the two answers; "keep it" is the row's second control.
  action: 'cancel_booking',
  find: (userId, now) =>
    safely('booking_refunded', async () => {
      /*
       * Only what has not happened yet, and the APPOINTMENTS are what know.
       *
       * This ranged the job on `start_time`, which a package does not have —
       * so a refunded package with sessions still ahead raised nothing, for
       * exactly the bookings worth the most. After the appointment there is
       * nothing left to cancel, and a card asking about last Tuesday is the
       * noise that teaches an owner to stop reading it; that rule is unchanged,
       * it is just asked of the sessions now.
       */
      const ahead = await appointmentDetailsBetween(
        supabaseServer,
        userId,
        new Date(now).toISOString()
      );
      const aheadJobs = [...new Set(ahead.map(a => a.bookingId))];
      if (aheadJobs.length === 0) return [];

      const { data } = await supabaseServer
        .from('scheduling_bookings')
        .select('id, contact_id, start_time, updated_at, created_at, service:scheduling_services(service_name), contact:crm_contacts(first_name, last_name, email)')
        .eq('user_id', userId)
        .in('id', aheadJobs)
        .eq('status', 'confirmed')
        .eq('payment_status', 'refunded')
        .order('start_time', { ascending: true })
        .limit(50);

      const rows = (data || []).filter(row => row.contact_id);
      if (rows.length === 0) return [];

      // Already answered "keep it" — asked once, not every morning.
      const kept = await keptAfterRefund(userId, rows.map(r => r.id as string));

      const items: GapItem[] = rows
        .filter(row => !kept.has(row.id as string))
        .map(row => {
          const service = (Array.isArray(row.service) ? row.service[0] : row.service) as { service_name?: string } | undefined;
          const contact = ((Array.isArray(row.contact) ? row.contact[0] : row.contact) || {}) as { first_name?: string; last_name?: string; email?: string };
          return {
            contactId: row.contact_id as string,
            name: personName(contact),
            note: str(service?.service_name),
            since: (row.updated_at as string) || (row.created_at as string),
            entityId: row.id as string,
            eventAt: row.start_time as string,
            bookedAt: str(row.created_at),
          };
        });

      /*
       * WHAT ACTUALLY WENT BACK, AND WHEN. Only a full refund reaches this gap,
       * so there is no remainder to state and none is set: `refundableAmount`
       * stays absent. What is true is the amount returned, its date and the
       * reason recorded with it.
       */
      await quietly('booking_refunded', 'refund details', async () => {
        const money = await addBookingPaid(userId, items, item => item.entityId, { amount: false });
        if (!money) return;
        for (const item of items) {
          const m = item.entityId ? money.get(item.entityId) : undefined;
          if (!m || m.mixed || m.refunded <= 0) continue;
          item.paidAmount = m.gross;
          item.refundedAmount = m.refunded;
          item.paidCurrency = m.currency;
          item.paidAt = m.paidAt;
          item.paidMethod = m.method;
          item.refundedAt = m.refundedAt;
          item.refundReasonKey = m.refundReason ? `payments.refund.reason.${m.refundReason}` : undefined;
        }
      });
      return items;
    }),
};

/** Everything tracked, in the order a person would care about it. */
/**
 * A phase of a quoted job, waiting on the owner to say the work happened.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS HAS NO DATE, AND WHY THAT IS NOT THE BUG.
 *
 * A quote billed in phases carries `trigger: 'manual'` on every stage after the
 * first, and no due date at all. That is correct: nothing but the owner knows
 * when a renovation reached "באמצע", so no clock can bill it. The stage waits,
 * and `payment-stages/[id]/complete` bills it when the owner says so.
 *
 * The bug was that NOTHING TOLD THEM. There was no gap, the briefing never read
 * the table, and `CashWorkUnbilledDetector` — the detector named for exactly this
 * — excludes a booking covered by a plan instalment, and excludes a quoted
 * service again for being priced zero. The only control was inside a collapsed
 * section of the contact drawer, reachable if you already knew it was there.
 *
 * Meanwhile the money was reported as OWED: the orders page and the outstanding
 * total count a pending stage as a debt, so the owner was simultaneously not
 * told to act and told the client was late.
 *
 * `blocksOn: 'owner'` because that is exactly true, and it is what puts the row
 * on the Needs-you card. `staleAfterHours: 0` because the client is already
 * waiting the moment the phase is reachable — there is nothing to wait for.
 *
 * The action NAVIGATES rather than sends. Every other gap here has an answer a
 * button can give; this one asks the owner to decide the work is done, and no
 * button should decide that for them.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const stageAwaitingCompletion: GapDefinition = {
  id: 'stage_awaiting_completion',
  blocksOn: 'owner',
  staleAfterHours: 0,
  action: 'bill_stage',
  find: userId =>
    safely('stage_awaiting_completion', async () => {
      const { data: stages } = await supabaseServer
        .from('payment_plan_installments')
        .select('id, contact_id, amount, currency, label, created_at, proposal_id, booking_id, meeting_id')
        .eq('user_id', userId)
        .eq('trigger', 'manual')
        .eq('status', 'pending')
        .is('due_date', null)
        /*
         * Unbilled only. A stage that already has an invoice is the client's move
         * and belongs to `invoice_unpaid`; reporting it here as well would ask the
         * owner to bill something twice.
         */
        .is('invoice_id', null)
        .order('created_at', { ascending: true })
        .limit(50);

      const allStages = (stages || []).filter(row => row.contact_id);
      if (allStages.length === 0) return [];

      /*
       * ───────────────────────────────────────────────────────────────────────
       * A STAGE THAT BILLS A SESSION WAITS FOR THAT SESSION.
       *
       * The header above says "there is nothing to wait for: no date will ever
       * arrive to make it billable", and `staleAfterHours: 0` follows from it.
       * That is true of a quote phase, which has no date of its own.
       *
       * It is FALSE for a package, where the stage has an obvious date: the
       * session it bills for. A real series created six manual stages, one per
       * session, for meetings running from 8 October to 17 December — and the
       * card asked the owner to mark December's session done and invoice for
       * it, in October. Every one of the six.
       *
       * ───────────────────────────────────────────────────────────────────────
       * WHY THE FIRST FIX FOR THAT STOPPED WORKING, which is the bug here.
       *
       * It held a stage against its `booking_id`. That worked while each
       * session had a booking of its own, and a package is now ONE container
       * booking with N `scheduling_meetings` — so every stage of a package
       * shares the container's id, and `ProposalAcceptanceService` says what
       * the container is: "a container carries no time and the bookings
       * constraint therefore skips it."
       *
       * So `start` was always null, the fail-open below fired, and all six
       * stages were released the moment the quote was accepted. The guard did
       * not weaken — it became unreachable, because the column it read can
       * never hold a value for the case it was written for.
       *
       * The session is named by `meeting_id`, which the acceptance service has
       * stamped all along. Precedence is `billSessionOnCompletion`'s, so the
       * card and the biller agree about which session a stage belongs to:
       * the meeting first, the booking only for stages written before that
       * column existed.
       *
       * A stage whose `meeting_id` cannot be read does NOT fall back to the
       * booking. That fallback is the bug: the container has no time, so it
       * releases everything. It falls through to the same fail-open instead.
       * ───────────────────────────────────────────────────────────────────────
       */
      const meetingIds = [...new Set(allStages.map(row => row.meeting_id).filter(Boolean))] as string[];

      const meetingById = new Map<
        string,
        {
          start: string | null;
          end: string | null;
          session: number | null;
          status: string | null;
          /**
           * WHO answered for this hour (`outcome_by`, 20261078).
           *
           * Carried because the row this gap raises asks the owner to BILL,
           * and the strength of that ask depends entirely on who said the
           * meeting happened. `auto_complete_meetings` marks an overdue
           * meeting held because held is the only answer a clock has — the
           * date passing is not evidence anyone attended. Billing on that
           * without a person agreeing is how a client is invoiced for an hour
           * nobody sat through.
           */
          by: string | null;
        }
      >();
      for (const ids of chunked(meetingIds)) {
        const { data: meetings } = await supabaseServer
          .from('scheduling_meetings')
          .select('id, start_time, end_time, session_number, meeting_status, outcome_by')
          .eq('user_id', userId)
          .in('id', ids);
        for (const meeting of meetings || []) {
          meetingById.set(meeting.id as string, {
            start: (meeting.start_time as string) ?? null,
            end: (meeting.end_time as string) ?? null,
            session: (meeting.session_number as number) ?? null,
            status: (meeting.meeting_status as string) ?? null,
            by: (meeting.outcome_by as string) ?? null,
          });
        }
      }

      const bookingIds = [...new Set(allStages.map(row => row.booking_id).filter(Boolean))] as string[];

      const startByBooking = new Map<string, string | null>();
      for (const ids of chunked(bookingIds)) {
        const { data: bookings } = await supabaseServer
          .from('scheduling_bookings')
          .select('id, start_time')
          .eq('user_id', userId)
          .in('id', ids);
        for (const booking of bookings || []) {
          startByBooking.set(booking.id as string, (booking.start_time as string) ?? null);
        }
      }

      const nowMs = Date.now();
      const rows = allStages.filter(row => {
        const meeting = row.meeting_id ? meetingById.get(row.meeting_id as string) : undefined;

        if (meeting) {
          /*
           * A session that did not happen is not billable, and asking the owner
           * to mark one done is the same wrong question in another form. The
           * stage is not deleted — it comes back if the session is reinstated.
           *
           * `no_show` is deliberately NOT here: the hour was held, the client
           * did not come, and whether that is charged for is the owner's call
           * to make on a row they can see.
           *
           * `moved` should be unreachable: `moveMeeting` repoints a pending
           * unbilled stage at the new attempt precisely so the money follows
           * the session. If one appears anyway the invariant has broken, and
           * releasing it on a superseded date is the bug this block exists to
           * fix — so it is held, and said out loud rather than dropped in
           * silence.
           */
          if (meeting.status === 'cancelled') return false;
          if (meeting.status === 'moved') {
            logger.warn(
              { stageId: row.id, meetingId: row.meeting_id },
              'Pending stage still names a moved meeting; holding it rather than billing a superseded date'
            );
            return false;
          }

          // Unreadable time: the same fail-open as below, for the same reason.
          if (!meeting.start) return true;
          return Date.parse(meeting.start) <= nowMs;
        }

        if (!row.booking_id) return true;
        const start = startByBooking.get(row.booking_id as string);
        /*
         * A booking we could not read, or one with no time at all, is NOT
         * withheld. The stage is real and unbilled either way, and hiding it
         * over a missing join would lose the owner money silently — the
         * opposite failure from the one above, and the worse of the two.
         */
        if (!start) return true;
        return Date.parse(start) <= nowMs;
      });

      if (rows.length === 0) return [];

      const { data: contacts } = await supabaseServer
        .from('crm_contacts')
        .select('id, first_name, last_name, email')
        .eq('user_id', userId)
        .in('id', rows.map(row => row.contact_id as string));

      const nameById = new Map((contacts || []).map(c => [c.id as string, personName(c)]));

      /*
       * THE JOB THE PHASE BELONGS TO.
       *
       * Without it the row said only "באמצע" — "midway" — which is a label on a
       * payment schedule and means nothing standing on its own. Midway through
       * WHAT. The owner is being asked to confirm that a piece of work happened
       * and to bill someone for it, and the row did not name the work.
       *
       * Taken from the quote the phase was agreed in, which is where the job got
       * its name.
       */
      const proposalIds = [...new Set(rows.map(row => row.proposal_id).filter(Boolean))] as string[];

      const { data: quotes } = proposalIds.length
        ? await supabaseServer
            .from('proposals')
            .select('id, title')
            .eq('user_id', userId)
            .in('id', proposalIds)
        : { data: [] };

      const jobById = new Map((quotes || []).map(q => [q.id as string, str(q.title)]));

      /*
       * One row per PHASE, not per person — unlike the quote gaps above.
       *
       * A job billed in three phases genuinely has two decisions waiting, they
       * fall due at different times, and each is its own invoice. Collapsing them
       * would tell the owner one thing was waiting and hide the rest.
       */
      const items: GapItem[] = rows.map(row => {
        const meeting = row.meeting_id ? meetingById.get(row.meeting_id as string) : undefined;

        return {
        contactId: row.contact_id as string,
        name: nameById.get(row.contact_id as string) || 'Someone',
        /*
         * The job, then the phase of it. Either half alone is unreadable: the
         * job without the phase does not say which decision is waiting, and the
         * phase without the job does not say what it is a phase OF.
         */
        note: [jobById.get(row.proposal_id as string), str(row.label)]
          .filter(Boolean)
          .join(' · ') || undefined,
        /*
         * ─────────────────────────────────────────────────────────────────────
         * THE SESSION, WHERE THERE IS ONE.
         *
         * This was `created_at` for every stage, under the note that "a phase
         * has no date of its own, and that is the whole reason this gap
         * exists". True of a quote phase, and never true of a package: the
         * session IS the date.
         *
         * It read badly as well as wrongly. Five rows said "7 hours since they
         * approved the proposal" — all five identical, none of them about the
         * thing the owner was being asked to confirm. A session held last week
         * and still unbilled is older than one held this morning, and the card
         * could not tell them apart.
         *
         * `staleFrom` is the meeting's END, which is the distinction the field
         * was added for: `since` is what the row SAYS, and the question "did it
         * happen" cannot be answered until the session is over. Without it a
         * long session is asked about while it is still running.
         * ─────────────────────────────────────────────────────────────────────
         */
        since: meeting?.start ?? (row.created_at as string),
        staleFrom: meeting?.end ?? undefined,
        /*
         * WHICH session of the package, as a NUMBER.
         *
         * Composed into a sentence here it would ship English to a Hebrew
         * owner: this runs server-side, the gaps route resolves no language,
         * and `note` is rendered raw by the card. So the figure travels and the
         * card says "מפגש 3" in the reader's own words.
         *
         * Without it two sessions due to be billed produce two rows identical
         * to the character, and the owner cannot tell which one they just
         * billed.
         */
        sessionNumber: meeting?.session ?? undefined,
        /*
         * ─────────────────────────────────────────────────────────────────────
         * NOBODY HAS ACTUALLY SAID THIS HOUR HAPPENED.
         *
         * The row asks the owner to bill. How much that ask can be trusted
         * depends on who closed the meeting, and there are two very different
         * answers:
         *
         *   a person   the owner (or the client) was there and said so. The
         *              stage is simply waiting its turn to be invoiced.
         *   a clock    `auto_complete_meetings` marked it held because the
         *              date went by. Held is the only answer available to it —
         *              no-show and called-off are judgements about a room it
         *              was not in — and a date passing is not evidence anyone
         *              attended.
         *
         * The automation deliberately does not bill, precisely so this second
         * case reaches a person first. Flagged rather than hidden: the money is
         * genuinely waiting, and the owner is the only one who can say whether
         * it is owed. The card turns this into a sentence that explains itself
         * and a button that confirms before it charges.
         * ─────────────────────────────────────────────────────────────────────
         */
        autoHeld: meeting?.by === 'system' || undefined,
        entityId: row.id as string,
        /*
         * The JOB this phase belongs to, which is what the button opens.
         *
         * `entityId` above is the stage, because that is what
         * `payment-stages/[id]/complete` bills. It is not a booking, and the
         * card was passing it as one — so `&booking=` named a row that does not
         * exist in the bookings list and nothing expanded. Null where the stage
         * hangs off a proposal with no appointment behind it, in which case the
         * link degrades to the contact's list rather than naming a phantom.
         */
        /*
         * ─────────────────────────────────────────────────────────────────────
         * THE MEETING, WHERE THERE IS ONE — because that is what the drawer
         * calls a booking here.
         *
         * `booking_id` on a per-session stage is the CONTAINER: one booking
         * holding N meetings, which is the shape a package has had since
         * `ProposalAcceptanceService` stopped creating a child booking per
         * date. The drawer does not render that container. It splits a package
         * into one card per session, and gives each card
         * `booking.id = attempt.id` — the MEETING id — demoting the container
         * to `parent_booking_id`.
         *
         * So the link arrived naming a booking no card carried, `BookingsTab`
         * matched nothing, and the owner landed on a list of shut cards with
         * the row they were sent for indistinguishable from the rest.
         *
         * The meeting id is therefore not a different answer to the question,
         * it IS the booking to open for this row. The container stays the
         * fallback for every stage that has no meeting — a quote phase, and
         * any stage written before the column existed.
         * ─────────────────────────────────────────────────────────────────────
         */
        bookingId:
          (row.meeting_id as string | null) ?? (row.booking_id as string | null) ?? undefined,
        value: Number(row.amount) || undefined,
        currency: str(row.currency) || undefined,
        };
      });

      /* The plan this stage is part of: its total, its stages, the earlier
         ones and whether a card is saved on it. */
      const stageOf = new Map<string, { proposalId?: string; bookingId?: string }>(
        rows.map(row => [
          row.id as string,
          {
            proposalId: (row.proposal_id as string | null) ?? undefined,
            bookingId: (row.booking_id as string | null) ?? undefined,
          },
        ])
      );
      await quietly('stage_awaiting_completion', 'plan shape', () =>
        addPlanShape(userId, items, stageOf)
      );
      return items;
    }),
};

/**
 * A meeting whose time has passed and which nobody has marked.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS A GAP AND NOT MERELY UNTIDY
 *
 * Marking a meeting has always been optional admin with no consequence, so most
 * are never marked. Three things depend on it, and each one fails silently:
 *
 *   · A QUOTED job cannot move. The drawer's quote step now asks "did the
 *     meeting happen?" rather than assuming it did the moment the clock passed
 *     — an honest question that nobody answers if they never open the contact.
 *   · The NO-SHOW rate is unknowable, so nothing can tell a business that one
 *     client in five does not turn up.
 *   · Under per-session billing (packages, scenario 2) the session is never
 *     invoiced. A forgotten tick becomes money that never arrives.
 *
 * `blocksOn: 'owner'` because nobody else can know what happened in a room they
 * were not in.
 *
 * `staleAfterHours: 2`, measured from the meeting's END via `staleFrom`.
 *
 * This was 12 hours from the START, which charged the wait to the wrong moment
 * twice over. A three-hour workshop was asked about while it was still running,
 * and a 15:30 appointment did not become a row until 03:30 the next morning —
 * so the evening glance at the card, which is when an owner actually closes off
 * the day, showed nothing about the day they had just worked.
 *
 * Measuring from the end makes the reasoning the comment always claimed come
 * true: the owner is never asked about a session they are still in, because the
 * end is in the future until it is not. Two hours is then only the grace for
 * one they have "only just left", rather than a number standing in for a
 * duration nobody looked up.
 *
 * ONLY WHAT CAN STILL BE MARKED. `confirmed` and `pending` are the two states a
 * marking decision applies to. Completed, no-show and cancelled ARE the answers.
 * And only bookings with a time: a product sale has no meeting to have happened.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const meetingUnmarked: GapDefinition = {
  id: 'meeting_unmarked',
  blocksOn: 'owner',
  staleAfterHours: 2,
  action: 'mark_meeting',
  find: (userId, now) =>
    safely('meeting_unmarked', async () => {
      const { data: bookings } = await supabaseServer
        .from('scheduling_bookings')
        .select('id, contact_id, start_time, end_time, status, meeting_status, created_at, service:scheduling_services(service_name, sale_mode)')
        .eq('user_id', userId)
        .in('status', ['confirmed', 'pending'])
        /*
         * Nobody has answered yet — which is the entire question this gap asks.
         *
         * The status pair was the answer while an outcome overwrote the status.
         * It is not any more: a meeting marked held keeps `status: 'confirmed'`,
         * so this gap went on asking "what happened at this meeting?" about
         * meetings the owner had already told it about, and no number of
         * answers would make it stop.
         */
        .is('meeting_status', null)
        .not('start_time', 'is', null)
        /*
         * Already past. The staleness window in `findGaps` then holds it back
         * for another twelve hours — this bound only keeps the query from
         * dragging back every future appointment the business has.
         */
        .lt('start_time', new Date().toISOString())
        /*
         * And not older than the window above. An account arriving with a year
         * of never-marked history would otherwise show a count that never moves
         * however many an owner answers.
         */
        .gte(
          'start_time',
          new Date(Date.now() - UNMARKED_MAX_AGE_DAYS * 24 * 60 * 60 * 1000).toISOString()
        )
        .order('start_time', { ascending: false })
        .limit(UNMARKED_SCAN_LIMIT);

      /* The pass's own clock (`findGaps` injects it), so every gap in one pass
         agrees about when "now" is and a test can fix it. */
      const nowMs = now.getTime();
      const fromMs = nowMs - UNMARKED_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
      const byOwnClock = (bookings || []).filter(row => row.contact_id);

      /*
       * ── AND THE BOOKINGS WHOSE OWN CLOCK SAYS NOTHING ABOUT THE MEETING ──────
       *
       * The query above finds a booking by ITS start time. A package container
       * has none (its hours are its sessions), and a series that began four
       * months ago is outside the window however recent its last session was.
       * Neither was ever asked about here, so a package session nobody marked
       * was asked about nowhere (ClickUp 1gaepaw0wjg).
       *
       * So the unanswered MEETINGS in the same window name their bookings too,
       * and the window applies to the meeting's time. Same statuses, and the
       * booking's own `meeting_status` must still be null: the mirror keeps it
       * null while any session is open, and a non-null one is an answer given
       * at the booking, which this gap must not ask again.
       * ─────────────────────────────────────────────────────────────────────────
       */
      const discovered = await readUnansweredMeetingsBetween(supabaseServer, userId, {
        from: new Date(fromMs).toISOString(),
        to: new Date(nowMs).toISOString(),
        limit: UNMARKED_SCAN_LIMIT,
        ascending: false,
      });
      const known = new Set(byOwnClock.map(row => row.id as string));
      const extraIds = [...new Set(discovered.meetings.map(m => m.bookingId))].filter(id => !known.has(id));
      const wanted = new Set(extraIds);
      const extra: typeof byOwnClock = [];
      await quietly('meeting_unmarked', 'bookings found by meeting', async () => {
        for (const ids of chunked(extraIds)) {
          const { data: more, error } = await supabaseServer
            .from('scheduling_bookings')
            .select('id, contact_id, start_time, end_time, status, meeting_status, created_at, service:scheduling_services(service_name, sale_mode)')
            .eq('user_id', userId)
            .in('status', ['confirmed', 'pending'])
            .is('meeting_status', null)
            .in('id', ids);
          if (error) throw error;
          /* Said again in memory: a filter that silently stopped matching would
             ask about a cancelled job or an answered one. */
          for (const row of more || []) {
            const id = row.id as string;
            if (!wanted.has(id) || known.has(id) || !row.contact_id) continue;
            if (row.status !== 'confirmed' && row.status !== 'pending') continue;
            if (row.meeting_status !== null && row.meeting_status !== undefined) continue;
            known.add(id);
            extra.push(row);
          }
        }
      });

      const rows = [...byOwnClock, ...extra];
      if (rows.length === 0) return [];

      const { data: contacts } = await supabaseServer
        .from('crm_contacts')
        .select('id, first_name, last_name, email')
        .eq('user_id', userId)
        .in('id', rows.map(row => row.contact_id as string));

      const nameById = new Map((contacts || []).map(c => [c.id as string, personName(c)]));

      /*
       * ── THE HOURS BEING ASKED ABOUT ARE THE MEETINGS, NOT THE BOOKING ────────
       *
       * `start_time` on the booking is the FIRST hour it was made for. When the
       * owner moves the appointment, the new hour is written as a meeting and
       * the booking's `meeting_status` is re-derived from the meetings (null:
       * something is still to come), but the booking's own time stays where it
       * was. Read alone, the pair then says "an hour 13 days ago, nobody marked
       * it", and the card asked "Did it happen?" about an appointment the owner
       * had just moved to next week (ClickUp 1gaepaw0wjg).
       *
       * So where the booking has meetings, EVERY unanswered meeting that has
       * started inside the window is its own row (owner decision for series:
       * sessions 2 and 3 unmarked are two rows, and they may differ, one held
       * and one missed). A moved row is never asked about. Each row's `since`
       * is its meeting's start and `staleFrom` its end, so a meeting still in
       * progress is held back by the same window as any other.
       *
       * A booking with no meeting rows keeps the booking's own time: the old
       * behaviour. A failed meeting read falls back to it too (the rows found
       * by meeting still describe their own bookings), never hiding a question.
       * ─────────────────────────────────────────────────────────────────────────
       */
      const read = await readMeetingsForBookings(supabaseServer, userId, rows.map(row => row.id as string));
      const facts: BookingMeetings = read.ok
        ? read
        : { ok: true, byBooking: groupMeetings(discovered.meetings) };

      /* Quote-priced services: marking the meeting is what lets the quote move. */
      const quoted = new Set<string>();
      const items: GapItem[] = [];
      for (const row of rows) {
        const service = Array.isArray(row.service) ? row.service[0] : row.service;
        if ((service as { sale_mode?: string } | null)?.sale_mode === 'proposal') {
          quoted.add(row.id as string);
        }
        const clock = clockOf(row);
        const series = isSeries(clock, facts);
        for (const slot of pastUnansweredSlots(clock, facts, nowMs, fromMs)) {
          items.push({
            contactId: row.contact_id as string,
            name: nameById.get(row.contact_id as string) || 'Someone',
            bookedAt: str(row.created_at),
            // The service, so the row says which meeting it is asking about.
            note: str((service as { service_name?: string } | null)?.service_name),
            /*
             * The START, not the end: it is what the owner recognises ("the 10am
             * on Tuesday"), and it is what the staleness window measures from.
             */
            since: slot.start,
            /*
             * The wait runs from the END. Falls back to the start for a meeting
             * with no end recorded, which is the old behaviour for that row
             * rather than a meeting that can never become stale.
             */
            staleFrom: slot.end ?? slot.start,
            entityId: row.id as string,
            /* Which session, so two rows for one booking stay two rows and the
               link opens the session asked about. Absent on a legacy booking. */
            meetingId: slot.meetingId ?? undefined,
            sessionNumber: series && typeof slot.sessionNumber === 'number' ? slot.sessionNumber : undefined,
            /* Whether the card's booking-level buttons answer THIS meeting (SA B1). */
            /* Only on a full read: from the partial list a failed read leaves,
               "the one latest attempt" cannot be judged, and false is safe (the
               card opens the drawer instead). */
            answersThroughBooking: slot.meetingId
              ? read.ok && answersThroughBooking(
                  { id: slot.meetingId, start: slot.start, sessionNumber: slot.sessionNumber },
                  clock.start_time,
                  meetingsToJudge(clock, facts)
                )
              : undefined,
          });
        }
      }
      /* Newest first, as the query always ordered them, and the same ceiling. */
      items.sort((a, b) => Date.parse(b.since) - Date.parse(a.since));
      items.splice(UNMARKED_SCAN_LIMIT);

      /*
       * WHAT WAITS ON THE ANSWER, AND WHAT MONEY IS HELD.
       *
       * A quote waits where the service is quote-priced. Billing waits where
       * nothing has been paid and no invoice raised. Both read, never assumed:
       * if either read fails, `waitingOn` is left absent rather than half-said.
       */
      await quietly('meeting_unmarked', 'what waits', async () => {
        const money = await addBookingPaid(userId, items, item => item.entityId, { withZero: true });
        await addBookingInvoice(userId, items, item => item.entityId);
        if (!money) return;
        for (const item of items) {
          const id = item.entityId as string;
          const waits: Array<'quote' | 'billing'> = [];
          if (quoted.has(id)) waits.push('quote');
          else if (item.paidAmount === 0 && item.invoiceRaised === false) waits.push('billing');
          item.waitingOn = waits;
        }
      });
      return items;
    }),
};

/**
 * A meeting the platform closed off, while it can still be corrected.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SECOND CHANCE, AND WHY IT IS A GAP RATHER THAN A NOTICE.
 *
 * `auto_complete_meetings` marks every past meeting `completed`, because that
 * is the only one of the three answers it can give. For the meetings that were
 * actually no-shows it is wrong, and wrong in a way that pays: a no-show is the
 * basis for a fee, and it feeds `retention.no_show_rate` and its baseline.
 *
 * Completing the booking also takes it out of `meeting_unmarked` — that gap
 * matches `confirmed` and `pending` — so the owner's prompt disappears at the
 * same moment the assumption is recorded. This puts it back, for a week, with
 * the automation's answer shown rather than hidden.
 *
 * `blocksOn: 'owner'` because only the owner knows, and `staleAfterHours: 0`
 * because the question is live the moment the platform answers it for them.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const MEETING_TRIAGE_DAYS = 7;

const meetingAutoCompleted: GapDefinition = {
  id: 'meeting_auto_completed',
  blocksOn: 'owner',
  staleAfterHours: 0,
  /*
   * The SAME action the unmarked gap uses. It navigates to the booking, where
   * all three marks already are — which is exactly right here, because the
   * correction this row invites is "no-show", and no single button can offer a
   * choice of three.
   */
  action: 'mark_meeting',
  find: userId =>
    safely('meeting_auto_completed', async () => {
      const since = new Date(
        Date.now() - MEETING_TRIAGE_DAYS * 24 * 60 * 60 * 1000
      ).toISOString();

      const { data: marks } = await supabaseServer
        .from('crm_activities')
        .select('source_entity_id, created_at')
        .eq('user_id', userId)
        .eq('activity_type', 'booking_auto_completed')
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(UNMARKED_SCAN_LIMIT);

      const markedAt = new Map<string, string>();
      for (const row of marks || []) {
        const id = row.source_entity_id as string | null;
        /* First wins: the list is newest-first and a booking is only marked
           once, so a duplicate could only come from a replayed queue row. */
        if (id && !markedAt.has(id)) markedAt.set(id, row.created_at as string);
      }

      if (markedAt.size === 0) return [];

      /*
       * Only the ones STILL carrying the automation's answer.
       *
       * An owner who has already corrected one to `no_show` — or cancelled it,
       * or re-opened it — has answered, and the row must go. The marker stays
       * in the timeline as the record of what the platform did; this filter is
       * what stops it also being a standing question.
       */
      const { data: bookings } = await supabaseServer
        .from('scheduling_bookings')
        /* ONE STRING LITERAL, NEVER CONCATENATED. supabase-js parses this
           select at the TYPE level, which needs a literal: a `+` makes it
           plain `string`, the parser gives up, and every row becomes
           `GenericStringError` — which is dozens of "Property 'x' does not
           exist" errors from this one query. */
        .select(
          'id, contact_id, start_time, created_at, status, meeting_status, outcome_by, service:scheduling_services(service_name)'
        )
        .eq('user_id', userId)
        /*
         * NOT filtered on the booking's `meeting_status` any more. The
         * automation now answers ONE MEETING (`completeMeeting`, ClickUp
         * 1gaepaw0wjg), and on a package the booking's status is the mirror of
         * its next unsettled session: null while sessions remain, though the
         * session the clock closed reads held. The booking-level test below
         * still applies to bookings with no meeting rows, exactly as before.
         */
        .in('id', [...markedAt.keys()]);

      /*
       * …and still the MACHINE'S answer, which the status alone cannot say.
       *
       * The rule above was written for a CORRECTION: an owner who answers
       * no-show or called-off changes `meeting_status`, and the row drops out
       * on its own. But the likeliest answer of the three is agreement — the
       * meeting did happen — and confirming it leaves `meeting_status: 'held'`
       * exactly as the automation left it. Nothing moved, so nothing noticed.
       *
       * The owner was therefore asked "did this happen?" about a meeting they
       * had already confirmed AND raised the invoice for, every day, with the
       * only way out being to answer it wrongly.
       *
       * `outcome_by` is the distinction and has been carried since migration
       * 20261078: `'system'` is the clock; `'owner'` and `'client'` are
       * people, and a person's answer ends the question.
       */
      /* Both halves of "still the automation's answer", for the BOOKING. */
      const bookingStillMachines = (row: { meeting_status?: unknown; outcome_by?: unknown }) =>
        row.meeting_status === 'held' && row.outcome_by === 'system';

      const candidates = (bookings || []).filter(row => row.contact_id);
      if (candidates.length === 0) return [];

      /*
       * ── WHICH MEETINGS THE CLOCK CLOSED ─────────────────────────────────────
       *
       * The automation writes `held` with `outcome_by: 'system'` on the meeting
       * it closed (directly, or through the booking's sync on a single
       * appointment), plus the `booking_auto_completed` marker keyed on the
       * booking. So the meetings still carrying the machine's answer, closed
       * inside the triage week, are the rows: each with its OWN time, which on
       * a package or a make-up is not the booking's first hour.
       *
       * Where the booking has meeting rows and none of them carries it, an
       * owner has answered at the meeting, unless the sync failed. The booking
       * test is the fallback for that, and for no meeting rows or a failed
       * read: the old behaviour, never a hidden question.
       * ───────────────────────────────────────────────────────────────────────
       */
      const facts = await readMeetingsForBookings(
        supabaseServer,
        userId,
        candidates.map(row => row.id as string)
      );
      const sinceMs = Date.parse(since);
      const closed = new Map<string, MeetingFact[]>();
      for (const row of candidates) {
        const meetings = meetingsToJudge(clockOf(row), facts);
        if (!meetings) continue;
        const byClock = liveMeetings(meetings).filter(meeting => {
          if (meeting.status !== 'held' || meeting.outcomeBy !== 'system') return false;
          const at = meeting.outcomeAt ? Date.parse(meeting.outcomeAt) : NaN;
          return !Number.isFinite(at) || at >= sinceMs;
        });
        if (byClock.length > 0) closed.set(row.id as string, byClock);
      }

      const rows = candidates.filter(row => closed.has(row.id as string) || bookingStillMachines(row));
      if (rows.length === 0) return [];

      const { data: contacts } = await supabaseServer
        .from('crm_contacts')
        .select('id, first_name, last_name, email')
        .eq('user_id', userId)
        .in('id', rows.map(row => row.contact_id as string));

      const nameById = new Map((contacts || []).map(c => [c.id as string, personName(c)]));

      const items: GapItem[] = rows.flatMap(row => {
        const service = Array.isArray(row.service) ? row.service[0] : row.service;
        const base = {
          contactId: row.contact_id as string,
          name: nameById.get(row.contact_id as string) || 'Someone',
          note: str((service as { service_name?: string } | null)?.service_name),
          entityId: row.id as string,
          bookedAt: str(row.created_at),
        };
        const meetings = closed.get(row.id as string);
        if (!meetings) {
          return [{
            ...base,
            /* The MEETING's own time, not the moment it was marked: "the 10am on
               Tuesday" is what the owner recognises, here as everywhere else. */
            since: row.start_time as string,
            /* When the clock marked it. */
            heldAt: markedAt.get(row.id as string),
          }];
        }
        const series = isSeries(clockOf(row), facts);
        /* One row per meeting the clock closed, each at its own hour. */
        const all = meetingsToJudge(clockOf(row), facts);
        return meetings.map(meeting => ({
          ...base,
          since: meeting.start,
          heldAt: meeting.outcomeAt ?? markedAt.get(row.id as string),
          meetingId: meeting.id,
          sessionNumber: series && typeof meeting.sessionNumber === 'number' ? meeting.sessionNumber : undefined,
          /* Whether the card's confirm / no-show answer THIS meeting (SA B1). */
          answersThroughBooking: answersThroughBooking(meeting, row.start_time as string | null, all),
        }));
      });

      /* What it triggered: paid so far, and whether an invoice exists. */
      await quietly('meeting_auto_completed', 'money', async () => {
        await addBookingPaid(userId, items, item => item.entityId, { withZero: true });
        await addBookingInvoice(userId, items, item => item.entityId);
      });
      return items;
    }),
};

/**
 * A quote with a deadline on it that nobody has answered.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SAME PROPOSALS AS `quote_awaiting_client`, NARROWED TO THE DATED ONES —
 * and a different answer to "whose move is it".
 *
 * An undated quote sitting unanswered is the client's move: they have it, they
 * will reply or they will not, and telling the owner every morning is the
 * nagging this registry's header warns about. A quote with a date is not that.
 * It is an offer the business made that expires, and the thing that expires is
 * the owner's — once the date passes, the sale is gone and no amount of
 * chasing brings that price back.
 *
 * So the two differ in exactly the way `blocksOn` exists to express, which is
 * why this is a second definition rather than a flag on the first. The
 * chaser still hangs off `quote_awaiting_client` and follows up on BOTH; this
 * is only about which ones the owner is shown.
 *
 * Ordered by the deadline, nearest first: the list is about time running out,
 * so the one running out soonest belongs at the top.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/**
 * A quote whose date has passed, still unanswered.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `quote_deadline_unanswered` above watches a deadline approach and stops
 * matching the moment it arrives — `.gte('valid_until', today)`. The quote then
 * fell through to `quote_awaiting_client`, which filters on status alone and so
 * chased it for ever. Every one of those chases was doomed: the client's page
 * is the only component that checks the date, and it refuses them. Reported
 * from My Day, with the client's refusal screenshotted beside it.
 *
 * This is the row that replaces the nagging. It exists because expiry is now a
 * STATE — `expireLapsedQuotes` writes it hourly — so the quote leaves
 * `quote_awaiting_client` of its own accord the moment it lapses, rather than
 * by every reader learning to compare dates.
 *
 * The action is `extend_quote`, not another chase. Once the price has lapsed
 * the client cannot act at all; the only move on the board is the owner's, and
 * it is to put the offer back with a new date.
 *
 * No `staleAfterHours`: an expired quote is stuck the moment it expires. The
 * three days the client was given are already spent — that is what the date
 * meant.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const quoteExpired: GapDefinition = {
  id: 'quote_expired',
  blocksOn: 'owner',
  staleAfterHours: 0,
  action: 'extend_quote',
  /* No `now`: this gap reads the state the sweep wrote, not the clock. That is
     the whole point of making expiry a state — see `expireLapsedQuotes`. */
  find: userId =>
    safely('quote_expired', async () => {
      const { data } = await supabaseServer
        .from('proposals')
        .select(
          'id, contact_id, title, total, currency, sent_at, viewed_at, valid_until, booking_id, package_booking_id, contact:crm_contacts(first_name, last_name, email)'
        )
        .eq('user_id', userId)
        /*
         * The written state, not a date comparison. `expireLapsedQuotes` is
         * what puts a quote here, and reading the status rather than the clock
         * is what keeps this row and the client's page from ever disagreeing
         * about whether the offer still stands.
         */
        .eq('status', 'expired')
        /*
         * Superseded quotes are excluded by their own status, so a revised
         * price does not drag its predecessor onto the card: `supersedes_id`
         * points the other way and the old row is stamped when the new one is
         * sent.
         */
        .order('valid_until', { ascending: false })
        .limit(50);

      const items: GapItem[] = (data || []).map(row => {
        const contact = (Array.isArray(row.contact) ? row.contact[0] : row.contact) || {};
        return {
          contactId: row.contact_id as string,
          name: personName(contact),
          note: str(row.title),
          /* The day it LAPSED, which is what the owner is being told about —
             not the day it was sent, which is the question the chasing row
             answered and this one no longer asks. */
          since: str(row.valid_until)
            ? `${row.valid_until}T23:59:59Z`
            : (row.sent_at as string) || new Date().toISOString(),
          eventAt: str(row.valid_until) || undefined,
          entityId: row.id as string,
          /* The booking the quote sits on, so "Open the quote" lands on it in
             the client's bookings, where the quote is drawn, not on the client. */
          bookingId: ((row.package_booking_id as string | null) ?? (row.booking_id as string | null)) ?? undefined,
          /* An expired quote's `status` is always `expired`, so it cannot say
             this — `viewed_at` can. Whether they ever looked decides if an
             extension is worth offering. */
          contextKey: row.viewed_at
            ? 'gaps.context.quote_viewed'
            : 'gaps.context.quote_unopened',
          value: Number(row.total) || undefined,
          currency: str(row.currency) || undefined,
        };
      });
      /* When they opened it, the extension it already had, the chases sent,
         and their last other quote. */
      await quietly('quote_expired', 'quote trail', () =>
        addQuoteTrail(userId, items, { lastQuote: true })
      );
      return items;
    }),
};

const quoteDeadlineUnanswered: GapDefinition = {
  id: 'quote_deadline_unanswered',
  /*
   * THE CLIENT'S MOVE, LIKE EVERY OTHER QUOTE WAITING ON AN ANSWER.
   *
   * It was `owner`, on the reasoning that an offer which expires is the
   * owner's. But the owner's move here was only ever "chase it", which is the
   * quote chaser's job, so the card asked the owner to do by hand what a
   * switched-on chaser exists to do. Reported from a live account, where the
   * press was then refused by the weekly reminder limit. The owner asked:
   * why deal with it at all if there are chasers?
   *
   * Now it follows the chaser (`chase_quotes`, `alsoGapIds`): hidden while the
   * chaser is on, back on the card when it is off. When the date passes the
   * quote moves to `quote_expired`, which IS the owner's: only they can put
   * the offer back with a new date.
   */
  blocksOn: 'client',
  /* The same three days the client gets before anybody is told to act. */
  staleAfterHours: 72,
  action: 'chase_quote',
  find: (userId, now) =>
    safely('quote_deadline_unanswered', async () => {
      const { data } = await supabaseServer
        .from('proposals')
        .select('id, contact_id, status, title, total, currency, sent_at, valid_until, extended_at, extended_from, booking_id, package_booking_id, contact:crm_contacts(first_name, last_name, email)')
        .eq('user_id', userId)
        .in('status', ['sent', 'viewed'])
        .lt('sent_at', hoursAgo(now, 72))
        /* The whole point of this gap. An undated quote stays with
           `quote_awaiting_client`, where it is the client's move. */
        .not('valid_until', 'is', null)
        /*
         * And still open. A lapsed quote is a different conversation — the
         * price is withdrawn by its own terms — and "follow up" is the wrong
         * thing to offer for it.
         */
        .gte('valid_until', now.toISOString().slice(0, 10))
        .order('valid_until', { ascending: true })
        .limit(50);

      const items: GapItem[] = (data || []).map(row => {
        const contact = (Array.isArray(row.contact) ? row.contact[0] : row.contact) || {};
        return {
          contactId: row.contact_id as string,
          name: personName(contact),
          note: str(row.title),
          /*
           * ── THE CLOCK RESTARTS WHEN THE OWNER PUTS IT BACK ────────────────
           *
           * The day it was sent, UNLESS it has been extended since. "How long
           * have they had it" is still the question, but an extended quote is a
           * fresh window: the client has had THIS offer since the extension,
           * and the owner has acted in between.
           *
           * Dating it from `sent_at` regardless is what made an extension look
           * like nothing had happened. Live account, 2026-11-16: an owner
           * extended a lapsed quote from the 13th to the 17th and the card came
           * back still dated the 13th, which reads as the same stale alert.
           */
          since:
            (row.extended_at as string | null) ||
            (row.sent_at as string) ||
            new Date().toISOString(),
          /*
           * The day the price is withdrawn by its own terms.
           *
           * Selected and sorted on since this gap existed, and never carried to
           * the card — so the row could say "9 days since you sent it" and not
           * "open until the 14th", which is the half that decides what to do
           * first. `mostUrgent` reads it to promote a quote about to lapse.
           *
           * `eventAt` rather than a field of its own: it already means "when
           * this one's moment is", which is exactly what a deadline is. The
           * meeting reminder uses it the same way.
           */
          eventAt: str(row.valid_until) || undefined,
          entityId: row.id as string,
          /* The booking the quote sits on, so "Open the quote" lands on it in
             the client's bookings, where the quote is drawn, not on the client. */
          bookingId: ((row.package_booking_id as string | null) ?? (row.booking_id as string | null)) ?? undefined,
          /* Opened or not. "They read it and said nothing" is a different
             conversation from "it never got looked at", and the deadline row
             offered the same chase for both. */
          contextKey: row.extended_at
            ? /* The owner's own last action, named. Beats either "read it" or
                 "never opened it", because what changed most recently is that
                 THEY moved the deadline. */
              'gaps.context.quote_extended'
            : row.status === 'viewed'
              ? 'gaps.context.quote_viewed'
              : 'gaps.context.quote_unopened',
          value: Number(row.total) || undefined,
          currency: str(row.currency) || undefined,
        };
      });
      /* When they opened it, and the chases already sent. */
      await quietly('quote_deadline_unanswered', 'quote trail', () => addQuoteTrail(userId, items));
      return items;
    }),
};


/**
 * The meeting happened and nobody ever asked to be paid for it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The card has always offered `send_invoice` for this — `moneyStep` returns it
 * the moment a held booking's money reads `needs_invoice` — but nothing ever
 * raised it as a TASK. The owner had to open the booking to find out, which
 * means they had to already suspect.
 *
 * `invoice_unpaid` does not cover it: that gap reads `payment_invoices`, so it
 * needs an invoice to exist. The whole failure here is that one never did.
 * `stage_awaiting_completion` does not either — it reads plan installments,
 * which a direct-price booking has none of.
 *
 * So the one case nothing watched was work done and never charged for, which
 * is the most expensive thing on this list to miss.
 *
 * NAVIGATES rather than posts. An invoice carries an amount, a due date and
 * tax, and a one-click raise from a dashboard would be deciding all three on
 * the owner's behalf — the same reasoning `bill_stage` and `write_quote` are
 * built on.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const bookingUnbilled: GapDefinition = {
  id: 'booking_unbilled',
  blocksOn: 'owner',
  /* The hour is over and the price was agreed when it was booked. Nothing is
     pending here but the asking. */
  staleAfterHours: 0,
  action: 'send_invoice',
  find: (userId, now) =>
    safely('booking_unbilled', async () => {
      const { data } = await supabaseServer
        .from('scheduling_bookings')
        /* ONE STRING LITERAL, NEVER CONCATENATED. supabase-js parses this
           select at the TYPE level, which needs a literal: a `+` makes it
           plain `string`, the parser gives up, and every row becomes
           `GenericStringError` — which is dozens of "Property 'x' does not
           exist" errors from this one query. */
        .select(
          'id, contact_id, start_time, created_at, status, meeting_status, outcome_at, service:scheduling_services(service_name, price, currency), contact:crm_contacts(first_name, last_name)'
        )
        .eq('user_id', userId)
        /* `complete()` writes this for an appointment AND for a handover, so
           one test covers a meeting that was held and a product that was given
           over. */
        .eq('meeting_status', 'held')
        .neq('status', 'cancelled')
        .order('start_time', { ascending: true })
        .limit(100);

      const held = (data || []).filter(row => row.contact_id);
      if (held.length === 0) return [];

      const bookingIds = held.map(row => row.id as string);

      /*
       * Three ways a booking can already be settled, and any one of them means
       * there is nothing to ask for:
       *
       *   an invoice      raised at all, in any state. A draft is somebody
       *                   part-way through this very task.
       *   a payment       taken at checkout, which is most direct-price work.
       *   a plan stage    `stage_awaiting_completion` owns those, and raising
       *                   both would ask twice for one sum.
       */
      const settled = new Set<string>();
      for (const ids of chunked(bookingIds)) {
        const [invoices, payments, stages] = await Promise.all([
          supabaseServer
            .from('payment_invoices')
            .select('booking_id')
            .eq('user_id', userId)
            .in('booking_id', ids),
          supabaseServer
            .from('payment_transactions')
            .select('booking_id')
            .eq('user_id', userId)
            .eq('status', 'succeeded')
            .in('booking_id', ids),
          supabaseServer
            .from('payment_plan_installments')
            .select('booking_id')
            .eq('user_id', userId)
            .in('booking_id', ids),
        ]);
        for (const source of [invoices.data, payments.data, stages.data]) {
          for (const row of source || []) {
            if (row.booking_id) settled.add(row.booking_id as string);
          }
        }
      }

      const nowMs = new Date(now).getTime();

      /*
       * ── THE HELD MEETING'S HOUR, NOT THE BOOKING'S FIRST ────────────────────
       *
       * The money is per booking and stays so. But "its hour has passed" and the
       * date the card shows belong to the meeting that was HELD, which after a
       * make-up or on a series is not `start_time` (ClickUp 1gaepaw0wjg): a
       * no-show on Nov 26 made up and held on Dec 10 said "held Nov 26". The
       * latest held meeting is the one asked about. No meeting rows, none
       * marked held (a sync that failed), or a failed read: the booking's own
       * time and `outcome_at`, as before.
       * ───────────────────────────────────────────────────────────────────────
       */
      const heldFacts = await readMeetingsForBookings(supabaseServer, userId, bookingIds);
      const heldSlotOf = new Map<string, ReturnType<typeof heldSlots>[number]>();
      for (const row of held) {
        const slots = heldSlots(clockOf(row), heldFacts);
        const latest = slots[slots.length - 1];
        if (latest) heldSlotOf.set(row.id as string, latest);
      }

      const items: GapItem[] = held
        .filter(row => {
          if (settled.has(row.id as string)) return false;
          /* Said again in memory, not only as a query filter. Billing for a
             booking that was called off is the worst thing this gap could
             cause, and a `.neq` that silently stopped matching would cause
             exactly that with nothing to show for it. */
          if (row.status === 'cancelled') return false;
          const service = (Array.isArray(row.service) ? row.service[0] : row.service) as
            | { price?: number | null }
            | undefined;
          /* Free work is not unbilled, it is free. A consultation offered at no
             charge must never become a task about money. */
          if (!service?.price || Number(service.price) <= 0) return false;
          /* Its hour has to have passed. `meeting_status` can be written early
             behind the testing flag, and billing for an hour still ahead is
             the one mistake this must never prompt. The held MEETING's hour
             where there is one. */
          const heldAt = heldSlotOf.get(row.id as string)?.start ?? (row.start_time as string | null);
          const start = heldAt ? new Date(heldAt).getTime() : NaN;
          return !Number.isFinite(start) || start <= nowMs;
        })
        .map(row => {
          const service = (Array.isArray(row.service) ? row.service[0] : row.service) as
            | { service_name?: string; price?: number | null; currency?: string | null }
            | undefined;
          const contact = ((Array.isArray(row.contact) ? row.contact[0] : row.contact) ||
            {}) as { first_name?: string; last_name?: string };
          const slot = heldSlotOf.get(row.id as string);
          return {
            contactId: row.contact_id as string,
            name: personName(contact),
            note: str(service?.service_name),
            since: slot?.start || (row.start_time as string) || (row.created_at as string),
            entityId: row.id as string,
            bookingId: row.id as string,
            /* The held session, so "Open the booking" lands on it. */
            meetingId: slot?.meetingId ?? undefined,
            value: Number(service?.price) || undefined,
            /* The price's own currency. `scheduling_services.currency` is the
               authority for what a client is charged (CLAUDE.md). */
            currency: str(service?.currency),
            bookedAt: str(row.created_at),
            /* When it was marked held: the held meeting's own answer first. */
            heldAt: (slot?.meetingId ? str(slot.outcomeAt) ?? str(slot.start) : undefined)
              ?? str(row.outcome_at)
              ?? str(row.start_time),
          };
        });

      /* What they have paid for other work, for "paid for others". */
      await quietly('booking_unbilled', 'client money', () =>
        addClientMoney(userId, items, { total: true })
      );
      return items;
    }),
};

/**
 * Paid for, and never handed over.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A dateless service — a course, a block of hours, a document — ends at a
 * handover rather than at a meeting, and `bookingNextStep` has drawn that step
 * for a long time: `DELIVER`, with `mark_delivered` on it. Its own comment
 * records what was missing, which is that nothing ASKED. The money landing
 * returned DONE, so the badge read "all finished" directly above a step that
 * was still open.
 *
 * This is the obligation half of the same pair as `booking_unbilled`: there,
 * work was done and never charged; here, money was taken and the work has not
 * been confirmed as given. Both can sit for months with nothing watching, and
 * this one is the one a client would complain about.
 *
 * Only ever a DATELESS service. A scheduled one ends at its meeting, and
 * `meeting_unmarked` already asks about that — the resolver draws the same
 * line, in the same words, for the same reason.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const deliveryUnconfirmed: GapDefinition = {
  id: 'delivery_unconfirmed',
  blocksOn: 'owner',
  staleAfterHours: 0,
  action: 'mark_delivered',
  find: (userId) =>
    safely('delivery_unconfirmed', async () => {
      const { data } = await supabaseServer
        .from('scheduling_bookings')
        /* ONE STRING LITERAL, NEVER CONCATENATED. supabase-js parses this
           select at the TYPE level, which needs a literal: a `+` makes it
           plain `string`, the parser gives up, and every row becomes
           `GenericStringError` — which is dozens of "Property 'x' does not
           exist" errors from this one query. */
        .select(
          'id, contact_id, start_time, created_at, status, meeting_status, service:scheduling_services(service_name, is_scheduled), contact:crm_contacts(first_name, last_name)'
        )
        .eq('user_id', userId)
        .neq('status', 'cancelled')
        .order('created_at', { ascending: true })
        .limit(100);

      /*
       * `delivered` and `isUnscheduled`, in the resolver's own words — see
       * `bookingNextStep`. Applied here rather than as query filters because
       * both read the SERVICE, which is an embedded row, and because the
       * definitions have to stay recognisably the same as the card's or the
       * two will drift into disagreeing about one booking.
       */
      const waiting = (data || []).filter(row => {
        if (!row.contact_id) return false;
        /* As above: stated in memory as well as in the query, because a
           cancelled job has no handover owed. */
        if (row.status === 'cancelled') return false;
        const service = (Array.isArray(row.service) ? row.service[0] : row.service) as
          | { is_scheduled?: boolean | null }
          | undefined;
        const dateless =
          service?.is_scheduled === false ||
          (service?.is_scheduled == null && !row.start_time);
        if (!dateless) return false;
        const delivered =
          row.meeting_status === 'held' ||
          (row.meeting_status == null && row.status === 'completed');
        return !delivered;
      });

      if (waiting.length === 0) return [];

      /*
       * A PACKAGE CONTAINER IS NOT A DATELESS PRODUCT.
       *
       * It carries no `start_time` — deliberately, because the hours belong to
       * its sessions and not to the purchase — so the "dateless" test above
       * swallows it whole. The first run on a real account duly asked the
       * owner to confirm they had "handed over" a course of treatments that is
       * three sessions into six.
       *
       * A package is delivered THROUGH its sessions, and each of those is
       * answered by `meeting_unmarked` or billed by
       * `stage_awaiting_completion`. There is no separate handover to confirm,
       * and asking for one would be asking about work the owner is still in
       * the middle of.
       *
       * Both shapes are excluded, because both exist: the newer package hangs
       * its sessions off the container as `scheduling_meetings`, the older one
       * as child bookings naming it as `parent_booking_id`.
       */
      const containers = new Set<string>();
      const candidateIds = waiting.map(row => row.id as string);
      for (const ids of chunked(candidateIds)) {
        const [meetings, children] = await Promise.all([
          supabaseServer
            .from('scheduling_meetings')
            .select('booking_id')
            .eq('user_id', userId)
            .in('booking_id', ids),
          supabaseServer
            .from('scheduling_bookings')
            .select('parent_booking_id')
            .eq('user_id', userId)
            .in('parent_booking_id', ids),
        ]);
        for (const row of meetings.data || []) {
          if (row.booking_id) containers.add(row.booking_id as string);
        }
        for (const row of children.data || []) {
          if (row.parent_booking_id) containers.add(row.parent_booking_id as string);
        }
      }

      /*
       * The money has to have ARRIVED. An unpaid course is the invoice gaps'
       * business, not this one — asking the owner to hand over work nobody has
       * paid for would be the opposite advice.
       */
      const bookingIds = waiting.map(row => row.id as string);
      const paid = new Set<string>();
      /*
       * A PLAN THAT IS STILL COLLECTING IS NOT A PAID-FOR JOB.
       *
       * The first version asked only whether any payment had succeeded, and on
       * a real account that lit up six courses bought on instalments — every
       * one of them still being charged for. `moneyStateFrom` has always drawn
       * this line properly: a plan counts as paid when `periodsPaid` reaches
       * `installmentCount`, not when it starts.
       *
       * So any instalment still to come disqualifies the booking. Cancelled
       * periods are not outstanding — a plan stopped halfway leaves the owner
       * with money and a decision, which `PLAN_STOPPED_UNDELIVERED` is the
       * card's answer to and which is not this row's question.
       */
      const stillCollecting = new Set<string>();
      for (const ids of chunked(bookingIds)) {
        const [payments, invoices, periods] = await Promise.all([
          supabaseServer
            .from('payment_transactions')
            .select('booking_id')
            .eq('user_id', userId)
            .eq('status', 'succeeded')
            .in('booking_id', ids),
          supabaseServer
            .from('payment_invoices')
            .select('booking_id, status')
            .eq('user_id', userId)
            .eq('status', 'paid')
            .in('booking_id', ids),
          supabaseServer
            .from('payment_plan_installments')
            .select('booking_id, status')
            .eq('user_id', userId)
            .in('booking_id', ids),
        ]);
        for (const source of [payments.data, invoices.data]) {
          for (const row of source || []) {
            if (row.booking_id) paid.add(row.booking_id as string);
          }
        }
        for (const row of periods.data || []) {
          const status = row.status as string;
          if (!row.booking_id) continue;
          if (status === 'paid' || status === 'cancelled') continue;
          stillCollecting.add(row.booking_id as string);
        }
      }

      const items: GapItem[] = waiting
        .filter(
          row =>
            paid.has(row.id as string) &&
            !stillCollecting.has(row.id as string) &&
            /* Delivered through its sessions — see `containers` above. */
            !containers.has(row.id as string)
        )
        .map(row => {
          const service = (Array.isArray(row.service) ? row.service[0] : row.service) as
            | { service_name?: string }
            | undefined;
          const contact = ((Array.isArray(row.contact) ? row.contact[0] : row.contact) ||
            {}) as { first_name?: string; last_name?: string };
          return {
            contactId: row.contact_id as string,
            name: personName(contact),
            note: str(service?.service_name),
            since: (row.created_at as string),
            entityId: row.id as string,
            bookingId: row.id as string,
            bookedAt: str(row.created_at),
          };
        });

      /* What was paid and when, and the invoice behind it, if any. */
      await quietly('delivery_unconfirmed', 'money', async () => {
        await addBookingPaid(userId, items, item => item.entityId);
        await addBookingInvoice(userId, items, item => item.entityId);
      });
      return items;
    }),
};

/**
 * A client wrote back, and it is still sitting with the owner.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * BOTH OUTCOMES OF THE MAIL AGENT, ON PURPOSE.
 *
 * A drafted reply is as much "waiting on you" as a question nobody could
 * answer: it is written, it is in the owner's Gmail, and until they press send
 * the client has heard nothing. Splitting the two into separate cards would
 * say the agent's internal classification out loud, when the owner's question
 * is the same either way — who is waiting for me?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE AGENT CLOSES THIS AND NOT THE OWNER
 *
 * Every other gap here closes because the thing it watches changed in this
 * database: an invoice was paid, a quote was sent, a meeting was marked. This
 * one closes in GMAIL, where the owner answers, and that writes nothing here —
 * no `email_sends` row, no activity.
 *
 * So the agent reports the closure itself. On a later run it reads the last
 * thing sent to that client, concludes `already_handled`, and records
 * `reply_handled`. That is what this find excludes, exactly as
 * `enquiry_unanswered` excludes the answers in `ANSWERED_ACTIVITIES`.
 *
 * The consequence worth stating: switch the agent off and these cards stop
 * clearing, because nothing else is watching the mailbox. The fourteen-day
 * window is the backstop for that, and for an owner who went on holiday.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/**
 * How long a client's waiting reply stays on the card (the window below).
 *
 * Exported, because the row that ages out of this window is RECORDED, not
 * dropped in silence (A1-R11): the lead-response cron's age-out step reads this
 * same number, so the fourteen days have one definition (SA SR-5, slice 7).
 */
export const CLIENT_REPLY_WAITING_DAYS = 14;

const clientReplyWaiting: GapDefinition = {
  id: 'client_reply_waiting',
  blocksOn: 'owner',
  /* Stuck the moment it exists. The client wrote; the clock started then, not
     when we noticed. */
  staleAfterHours: 0,
  action: 'answer_client',
  find: (userId, now) =>
    safely('client_reply_waiting', async () => {
      const RAISED_COLUMNS =
        'contact_id, activity_type, title, description, activity_date, created_at, source_capability, source_thread_id, draft_body, source_draft_id';
      const readRaised = (columns: string) =>
        supabaseServer
          .from('crm_activities')
          .select(columns)
          .eq('user_id', userId)
          .in('activity_type', ['reply_drafted', 'reply_needs_owner'])
          .gte('created_at', daysAgo(now, CLIENT_REPLY_WAITING_DAYS))
          .order('created_at', { ascending: true })
          .limit(50);

      /*
       * `client_message` (20261158) is the client's own message, verbatim. If
       * this code runs before that column exists, PostgREST refuses the WHOLE
       * select and every client-reply card disappears. So that one error
       * re-reads without it, and the card falls back to the quote as before.
       */
      let { data: raised, error: raisedError } = await readRaised(`${RAISED_COLUMNS}, client_message`);
      if (raisedError && isMissingColumnError(raisedError, 'client_message')) {
        logger.warn({ userId }, 'client_reply_waiting: crm_activities.client_message missing; reading without it');
        ({ data: raised, error: raisedError } = await readRaised(RAISED_COLUMNS));
      }

      /* Loosely typed: the select list is built at runtime, so the row shape is
         read field by field below, each through `str` or an explicit cast. */
      const rows = ((raised || []) as unknown as Array<Record<string, unknown>>).filter(r => r.contact_id);
      if (rows.length === 0) return [];

      const contactIds = [...new Set(rows.map(r => r.contact_id as string))];

      /*
       * Answered since. NOT bounded by the fourteen days above: a closure
       * recorded at any time settles what it closed, and a window on this side
       * would resurrect old cards.
       *
       * ───────────────────────────────────────────────────────────────────────
       * PER THREAD, NOT PER PERSON. Corrected 2026-11-12, found on live data.
       *
       * This built a set of CONTACT ids, while the comment above it said
       * "settles the thread". They disagreed, and the code won: one closed
       * conversation silenced every other escalation from that person, for
       * ever, because the lookup is deliberately unbounded in time.
       *
       * Measured on the live account the same day. One run wrote five rows for
       * one contact — three `reply_needs_owner` (a refund request and two
       * questions about overdue invoices) and two `reply_handled` for
       * unrelated threads. The two closures put the contact in this set, and
       * all three escalations vanished. A second contact on the same run, with
       * one escalation and no closure, rendered normally. The only difference
       * between them was this set.
       *
       * `source_thread_id` arrived in 20261118 and nothing was backfilled, so a
       * `reply_handled` written before it carries none. Those keep settling the
       * whole contact: it is what they have always meant, and reading them any
       * other way would bring back every card closed before that migration.
       * ───────────────────────────────────────────────────────────────────────
       */
      const { data: closed } = await supabaseServer
        .from('crm_activities')
        .select('contact_id, source_thread_id')
        .eq('user_id', userId)
        .in('contact_id', contactIds)
        .eq('activity_type', 'reply_handled');

      const settledThreads = new Set(
        (closed || []).map(r => r.source_thread_id as string | null).filter(Boolean) as string[]
      );
      /* Only the ones that cannot name a thread. */
      const settled = new Set(
        (closed || []).filter(r => !r.source_thread_id).map(r => r.contact_id as string)
      );

      /*
       * ───────────────────────────────────────────────────────────────────────
       * ALREADY ANSWERED FROM THE CARD, WITHOUT BEING FINISHED.
       *
       * Sending a reply here deliberately does not settle the row — the owner
       * says when a conversation is done. But the row has to SAY that a reply
       * went, or it renders after a reload exactly as it did before: an empty
       * box, no sign the client was answered, and a straight invitation to
       * answer them a second time.
       *
       * Read as a map of the newest `reply_sent` per contact, so the card can
       * show when it happened rather than merely that it did.
       * ───────────────────────────────────────────────────────────────────────
       */
      const { data: answered } = await supabaseServer
        .from('crm_activities')
        .select('contact_id, source_thread_id, created_at')
        .eq('user_id', userId)
        .in('contact_id', contactIds)
        .eq('activity_type', 'reply_sent')
        .order('created_at', { ascending: true });

      /*
       * KEYED BY THREAD, NOT BY PERSON, AND THAT WAS A REAL BUG.
       *
       * Keyed by contact, every row for a person inherited the newest reply
       * sent to ANY of their threads — so a conversation nobody had answered
       * announced "you replied a minute ago" because a different one had been.
       * Seen live on 2026-11-13: one person with six open threads, one of them
       * answered, and the card claiming the answer belonged to whichever
       * thread it happened to be showing.
       *
       * A reply answers a conversation. Rows that carry no thread — written
       * before the column existed — fall back to the contact, which is the
       * best that can be said about them.
       */
      const answeredAtForThread = new Map<string, string>();
      const answeredAtForContact = new Map<string, string>();
      for (const row of answered || []) {
        /* Ascending, so the last write wins and is the newest. */
        if (row.source_thread_id) {
          answeredAtForThread.set(row.source_thread_id as string, row.created_at as string);
        } else {
          answeredAtForContact.set(row.contact_id as string, row.created_at as string);
        }
      }

      const { data: people } = await supabaseServer
        .from('crm_contacts')
        .select('id, first_name, last_name')
        .eq('user_id', userId)
        .in('id', contactIds);

      const named = new Map((people || []).map(p => [p.id as string, personName(p)]));

      /* One card per PERSON, not per message. Three replies from one client
         still means one person waiting, and three rows would read as three
         problems. */
      const seen = new Set<string>();

      /*
       * ─────────────────────────────────────────────────────────────────────
       * THE CLOCK COMES FROM THE FIRST MESSAGE; THE WORDS FROM THE LAST.
       *
       * Collapsing a person's rows to ONE row meant one row decided both, and
       * the oldest won — which is right for "how long have they been waiting"
       * and wrong for everything the card actually shows. A client who wrote
       * on Monday and again on Thursday had Thursday's message filed, read and
       * summarised, and the card went on showing Monday's.
       *
       * It is the worse half of the trade: the owner is about to answer this
       * person, and they are shown the stale version of what was asked. Seen
       * live on 2026-11-10 — two rows on the same thread, the newer one
       * carrying the client's own words and the card displaying the older one
       * that had none.
       *
       * So `since` keeps the oldest unanswered message, because the wait
       * genuinely started there and `staleAfterHours: 0` measures from it, and
       * every line of content is taken from the newest. Both facts are true of
       * the same person, which is what the single card is claiming to be
       * about.
       * ─────────────────────────────────────────────────────────────────────
       */
      /*
       * ─────────────────────────────────────────────────────────────────────
       * BUILT FROM THE SURVIVORS, WHICH IS THE WHOLE POINT.
       *
       * This map used to be built over EVERY row, before the settled ones were
       * filtered out — so the newest row for a person could be one from a
       * thread they had just marked handled, and the card went on showing that
       * thread's subject, words and reasoning. Marking it handled appeared to
       * do nothing: the row came back looking identical, because it WAS the
       * same conversation being displayed by a different row.
       *
       * Reported on 2026-11-13: "I send the client the email and marked it as
       * handled and it keep coming back." The contact had six open threads and
       * one closed one, and the closed one was the newest.
       * ─────────────────────────────────────────────────────────────────────
       */
      const open = rows
        .filter(r => !settled.has(r.contact_id as string))
        /* And the thread itself, where the closure could name one. */
        .filter(r => !(r.source_thread_id && settledThreads.has(r.source_thread_id as string)));

      const latestFor = new Map<string, (typeof rows)[number]>();
      for (const r of open) {
        /* Ascending, so the last surviving write per contact is the newest. */
        latestFor.set(r.contact_id as string, r);
      }

      /* How many separate conversations this person is waiting on. One card
         per person is right; saying it stands for six is what stops the next
         one looking like the last one returning. */
      const openThreadsFor = new Map<string, number>();
      for (const r of open) {
        const id = r.contact_id as string;
        openThreadsFor.set(id, (openThreadsFor.get(id) ?? 0) + 1);
      }

      const items: GapItem[] = open
        .filter(r => {
          const id = r.contact_id as string;
          if (seen.has(id)) return false;
          seen.add(id);
          return true;
        })
        .map(oldest => {
          /* The oldest row is `oldest` and supplies only the clock. */
          const r = latestFor.get(oldest.contact_id as string) ?? oldest;
          /*
           * ───────────────────────────────────────────────────────────────────
           * TWO THINGS IN ONE COLUMN, SPLIT ON THE BLANK LINE BETWEEN THEM.
           *
           * The agent writes `description` as the client's own words, a blank
           * line, then its own note about them (see step11/step13 in
           * `draftClientReplies.steps.json`). They are stored together because
           * `crm_activities` has `title`, `description` and no third text
           * column — and the card needs both: the quote is the only part that
           * is the CLIENT speaking, and without it the owner has to open their
           * mailbox to find out what was actually said.
           *
           * The split is deliberately one-way and safe. A description with no
           * blank line — every row written before this, including the ones
           * already on screen — yields no quote and keeps its whole text as the
           * note, which is exactly what the card did before. So old rows render
           * as they always did rather than having their first sentence promoted
           * into a quotation they never were.
           * ───────────────────────────────────────────────────────────────────
           */
          /*
           * `str` returns `string | undefined`, and a row may legitimately
           * have no description — `ignore` and `already_handled` write none.
           * Calling `.split` on that throws, and because this whole `find` is
           * wrapped in `safely`, the throw does not surface: the gap just
           * returns nothing, so ONE bare row silently hides EVERY client-reply
           * card the owner has. Default to the empty string, which the `||`
           * chain below already knows how to fall through.
           */
          const described = str(r.description) ?? '';
          /*
           * The split is "the client's words, a blank line, then the agent's
           * note" — the shape the receptionist writes. `first` is the client's
           * half and becomes `quote` below; `rest` is the agent's and becomes
           * `note`. Both halves are used, so neither binding may be dropped.
           *
           * `?? ''` on the destructured head: with `noUncheckedIndexedAccess`
           * an index is `string | undefined` even when a `split` can never
           * return an empty array, and `first.replace` below needs a string.
           */
          const [firstParagraph, ...rest] = described.split(/\n\s*\n/);
          const first = firstParagraph ?? '';
          const afterTheBreak = rest.join('\n\n').trim();

          return {
          contactId: r.contact_id as string,
          name: named.get(r.contact_id as string) ?? '',
          /* What they asked, as the agent recorded it. Already written for a
             person to read. */
          note: afterTheBreak || described || str(r.title),
          /*
           * Their own words, present only where the agent recorded them.
           *
           * Line breaks collapsed to spaces: this is copied out of a mail body
           * and arrives with the sender's own CRLFs, which the card renders as
           * one clamped paragraph anyway. Normalising here means the stored
           * text stays verbatim while the row cannot inherit a stray `\r`.
           */
          quote: afterTheBreak
            ? first.replace(/\s*\r?\n\s*/g, ' ').trim() || undefined
            : undefined,
          /*
           * The thread's subject, which is how the owner recognises it.
           *
           * `note` above falls back to the title, but only when there is no
           * description — and the agent always writes one, so the subject was
           * stored on every row and shown on none. See `GapItem.subject`.
           */
          subject: str(r.title) || undefined,
          /*
           * The mail conversation this row is about, so the card can open it
           * and answer inside it. NULL on every row filed before the column
           * existed, and the card falls back to opening the contact.
           */
          threadId: str(r.source_thread_id) || undefined,
          /*
           * The reply the agent already wrote, where it wrote one.
           *
           * Only `reply_drafted` rows carry it, and its presence is what
           * turns the card's answer box from empty into a draft waiting for
           * one glance. The id beside it is the Gmail object, kept so that
           * sending from the card can remove the draft rather than leave it
           * behind to be sent a second time.
           */
          draftBody: str(r.draft_body) || undefined,
          draftId: str(r.source_draft_id) || undefined,
          /*
           * Whether the agent ANSWERED (a `reply_drafted` row) or handed the
           * message over (`reply_needs_owner`). A handed-over row can still carry
           * a holding reply in `draft_body`, so the draft alone cannot tell the
           * card which headline is true.
           */
          agentDrafted: r.activity_type === 'reply_drafted' || undefined,
          /*
           * The client's whole message as the agent fetched it (20261158),
           * so the card shows what was written rather than a model's optional
           * quote. Absent on older rows; the card then falls back to `quote`.
           */
          clientMessage: str(r.client_message) || undefined,
          /*
           * When the agent acted on this message: drafted a reply or handed it
           * over. The newest row's own `created_at`, the same row that decides
           * `agentDrafted`, so the card's story names the step that happened.
           */
          agentActedAt: r.source_capability === 'agent' ? str(r.created_at) || undefined : undefined,
          /*
           * When the owner last answered this person FROM THE CARD. The row
           * stays either way; this is what stops it looking untouched.
           */
          answeredAt:
            (r.source_thread_id
              ? answeredAtForThread.get(r.source_thread_id as string)
              : undefined) ?? answeredAtForContact.get(r.contact_id as string),
          /* Only when there is more than one, so the ordinary row says
             nothing extra. See `openThreadsFor`. */
          openThreads: (openThreadsFor.get(r.contact_id as string) ?? 1) > 1
            ? openThreadsFor.get(r.contact_id as string)
            : undefined,
          /*
           * WHERE THIS CARD CAME FROM, said in the reader's own language.
           *
           * A row an owner did not create and cannot place is a row they
           * distrust: nobody typed this, no form produced it, and until the
           * card says so there is nothing on screen connecting it to the agent
           * reading their mailbox. A key rather than a sentence, because gaps
           * are built server-side with no language resolved — the same reason
           * `contextKey` exists at all.
           *
           * Read off the ROW rather than assumed from the activity type.
           * These two types are only written by the receptionist today, so
           * assuming would be right and would quietly stop being right the
           * first time anything else wrote one. Rows filed before
           * `source_capability` was recorded honestly (it was hardcoded to
           * `chat`, see `MutateExecutor`) carry no claim rather than a false
           * one.
           */
          contextKey:
            r.source_capability === 'agent' ? 'gaps.from.reply_agent' : undefined,
          /* From the OLDEST row: how long they have been waiting, which did
             not restart when they chased. See the note above. */
          since: (oldest.activity_date as string) || (oldest.created_at as string),
          entityId: r.contact_id as string,
          };
        });

      /* Money they still owe, which an answer may well touch. */
      await quietly('client_reply_waiting', 'open money', () => addOpenMoney(userId, items));
      return items;
    }),
};

/**
 * A client whose record has more than one thing wrong with it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONLY ROW HERE ABOUT THE CLIENT'S CONDUCT, NOT THE OWNER'S
 *
 * Every other gap is an errand the owner owes. This is the other side, and
 * nothing in the product watched it: of 49 detectors, thirteen name a contact
 * and almost every one measures the business's own conduct towards them.
 *
 * ── SCORED AGAINST THIS BUSINESS, NOT AGAINST A RULE ────────────────────────
 *
 * It asked "did they miss 40% of their sessions" until 2026-11-16. Two
 * objections killed that, and the live data carried both: on one account the
 * clients sit at 25%, 23%, 21% and 16% missed, so a fixed line flags all of
 * them or none; and a client who buys fifty sessions cancels more of them than
 * one who buys six, which makes counts evidence of nothing.
 *
 * `clientScore` measures each client against what THIS business's clients
 * actually do — median and spread, rates shrunk towards the norm so a
 * three-session client cannot shout, and a prior where a business is too small
 * to have a norm at all.
 *
 * ── AND STILL A COMBINATION ─────────────────────────────────────────────────
 *
 * The score has to clear the line AND be driven by two different things. "We
 * are human and sometimes things happen": one bad stretch, however unusual,
 * stays on the client's own badge where the owner meets it only when they are
 * already looking at that person.
 *
 * ── NO DUPLICATE ALERTS ─────────────────────────────────────────────────────
 *
 * Money outstanding today is NOT a concern here. `invoice_unpaid` already
 * carries it, with a chase button this row cannot offer, and two rows about
 * one unpaid invoice is the card contradicting itself.
 *
 * ── NO ONE-CLICK ACTION ─────────────────────────────────────────────────────
 *
 * `action: null`, like `meeting_upcoming`. What this needs is a conversation —
 * asking for a deposit, or for payment before the next hour is held — in the
 * owner's words and their judgement about a relationship. The card already
 * carries "open the client", which is where that is decided.
 */
const clientNeedsAWord: GapDefinition = {
  id: 'client_needs_a_word',
  /* The owner's move: only they can decide what to ask for. */
  blocksOn: 'owner',
  /* True the moment it is true: the judgement behind it is already slow, taken
     over 180 days and across weeks of snapshots. */
  staleAfterHours: 0,
  action: null,
  find: (userId, now) =>
    safely('client_needs_a_word', async () => {
      const { computeClientStandings } = await import('@/lib/business-os/clients/clientStandingStore');
      const { persistedWeeks } = await import('@/lib/business-os/clients/clientConcerns');
      const { businessNorm, scoreClient, drivingSignals, displayScore, bandFromScore, FLAG_AT } =
        await import('@/lib/business-os/clients/clientScore');

      const standings = await computeClientStandings(supabaseServer, userId);
      if (standings.length === 0) return [];

      /*
       * Every snapshot for this account in one read, then grouped. A client has
       * only a handful — a row is written when the band moves, and otherwise at
       * most weekly — so this is cheaper than a query per person.
       */
      const { data: snapshots } = await supabaseServer
        .from('crm_client_standing')
        .select('contact_id, band, as_of')
        .eq('user_id', userId)
        .order('as_of', { ascending: false });

      const historyOf = new Map<string, Array<{ band: string; as_of: string }>>();
      for (const row of snapshots ?? []) {
        const key = String(row.contact_id);
        const list = historyOf.get(key) ?? [];
        list.push({ band: String(row.band), as_of: String(row.as_of) });
        historyOf.set(key, list);
      }

      /* What this business's own clients do, before anybody is called unusual. */
      const norm = businessNorm(standings.map(entry => entry.profile));

      const flagged = standings
        .map(entry => {
          const weeks = persistedWeeks(historyOf.get(entry.contactId) ?? [], now);
          const scored = scoreClient({ profile: entry.profile, norm, persistedWeeks: weeks });
          return { entry, scored, driving: drivingSignals(scored) };
        })
        /* The line, and the combination. Neither alone is enough. */
        .filter(({ scored, driving }) => scored.score >= FLAG_AT && driving.length >= 2);

      if (flagged.length === 0) return [];

      /* Scoped: `.in('id', …)` alone is a cross-tenant read under the service role. */
      const { data: contacts } = await supabaseServer
        .from('crm_contacts')
        .select('id, first_name, last_name, email')
        .eq('user_id', userId)
        .in('id', flagged.map(({ entry }) => entry.contactId));

      const nameOf = new Map(
        (contacts ?? []).map(row => [
          String(row.id),
          `${row.first_name ?? ''} ${row.last_name ?? ''}`.trim() || String(row.email ?? ''),
        ])
      );

      const items: GapItem[] = flagged
        .map(({ entry, scored, driving }) => {
          const name = nameOf.get(entry.contactId);
          if (!name) return null;

          const run = (historyOf.get(entry.contactId) ?? []).filter(
            row => row.band === 'watch' || row.band === 'at_risk'
          );
          const oldest = run.length > 0 ? run[run.length - 1].as_of : null;

          return {
            contactId: entry.contactId,
            name,
            /* How long this has been true, where the snapshots can say. */
            since: oldest ?? now.toISOString(),
            entityId: entry.contactId,
            /*
             * Only what actually drove the score. A signal worth no points is
             * not a reason, and "0 of 9 payments late" beside a name reads as
             * an accusation about the thing they did right.
             */
            /*
             * The score as a figure, 0–100, with the card's own firing line at
             * 60 — so every row here reads 60 or more and two of them can be
             * ranked against each other. The raw score is a sum of weighted
             * deviations and answers no question an owner asks.
             */
            score: displayScore(scored.score),
            /*
             * The same WORD the drawer badge shows, from the same score. The
             * card said only "more than one thing keeps going wrong" while the
             * badge beside that client's name said "needs attention" — two
             * vocabularies for one judgement, which is how an owner stops
             * trusting either.
             */
            band: bandFromScore(scored.score),
            concerns: driving.map(signal => ({
              key: signal.key,
              count: signal.count,
              ...(signal.of === undefined ? {} : { of: signal.of }),
            })),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      /* The run of trouble, counted: refunds, cancellations, what is still
         booked and what they have spent. */
      await addClientRecord(userId, items, now, row =>
        row.cancelled_by
          ? row.cancelled_by === 'client'
          : (row.cancellation_reason ?? '').startsWith(CLIENT_CANCELLED_PREFIX)
      );
      return items;
    }),
};

/**
 * A message to a client the pre-send gate held for the owner's OK
 * (Learning Loop Phase A slice 7, A2-R4, D-3, OQ-8).
 *
 * Read from the one store (`client_send_decisions`, `decision = 'hold'`), never
 * a second list: every live hold, and every expired one the briefing has not
 * named yet and that expired under a day ago. The contact names come in one
 * user-scoped read. Stale the moment it exists: the owner is the only one who
 * can answer, and the clock is three days.
 *
 * Takes no coverage argument: no agent works a held send (`findGaps` then
 * applies coverage centrally, and no agent declares this gap).
 */
/**
 * A refund the owner was not told the end of (Money fix B #6A, audit R-3).
 *
 * Still unconfirmed an hour on, or failed / canceled after the dialog had
 * closed. Which rows, and when they close, is `refundsNeedingOwner`'s call.
 *
 * REPORT ONLY (`action: null`, SA Q-4). A retry button would move money from a
 * card; the owner does that in the payment's own Refund dialog, which checks
 * the earlier refund with Stripe before it sends anything (#7a).
 */
const refundNotCompleted: GapDefinition = {
  id: 'refund_not_completed',
  blocksOn: 'owner',
  staleAfterHours: 0,
  action: null,
  find: (userId, now) =>
    safely('refund_not_completed', async () => {
      const since = new Date(now.getTime() - REFUND_ATTENTION_WINDOW_DAYS * 86_400_000).toISOString();
      const { data: rows, error } = await refundOutcomeReadRepository.listRecent(userId, since);
      if (error) throw error;
      if (!rows || rows.length === 0) return [];

      const { data: payments, error: paymentError } = await refundOutcomeReadRepository.paymentsFor(
        userId,
        [...new Set(rows.map(row => row.transaction_id))]
      );
      if (paymentError) throw paymentError;

      const flagged = refundsNeedingOwner(rows, payments ?? [], now.getTime());
      if (flagged.length === 0) return [];

      const contactOf = new Map((payments ?? []).map(p => [p.id, p.contact_id]));
      const contactIds = [...new Set(flagged.map(f => contactOf.get(f.row.transaction_id)).filter((id): id is string => !!id))];
      const { data: people } = contactIds.length
        ? await crmContactRepository.listBasic(userId, { ids: contactIds })
        : { data: [] };
      const named = new Map((people ?? []).map(person => [person.id, personName(person)]));

      return flagged.flatMap(({ row, state }): GapItem[] => {
        const contactId = contactOf.get(row.transaction_id);
        if (!contactId) {
          // Every gap row is about a person; a payment with no client cannot be one.
          logger.warn({ refundId: row.id, transactionId: row.transaction_id }, 'Refund needing the owner has no client; not shown');
          return [];
        }
        return [
          {
            contactId,
            name: named.get(contactId) ?? 'Someone',
            since: state === 'unconfirmed' ? row.created_at : row.updated_at,
            entityId: row.id,
            value: Number(row.amount),
            currency: row.currency,
            contextKey: state === 'unconfirmed' ? 'gaps.context.refund_unconfirmed' : 'gaps.context.refund_failed',
          },
        ];
      });
    }),
};

/**
 * A card plan Stripe ended before it was paid up, for a reason that could not
 * be told (money fix A-F3, owner decision 2026-12-13): no reason, a dispute, a
 * code we do not know, or a schedule-bound plan whose end cannot be compared
 * with its bound. `lib/payments/planEndedAtStripe.ts` decides; the webhook
 * marks the plan; the biller holds its periods.
 *
 * Two answers (SA code review A-F3, finding 1): `keep_billing` here lifts the
 * biller's hold on the plan; "close" is Stop plan on the booking, which closes
 * the remaining periods. The row closes on its own once no unpaid period is
 * left, or once she answers "keep billing" (the hold marker is gone).
 *
 * The figure is what is still open on THIS plan, in its own currency; nothing
 * is summed across plans.
 */
const planEndedUnclear: GapDefinition = {
  id: 'plan_ended_unclear',
  blocksOn: 'owner',
  staleAfterHours: 0,
  action: 'keep_billing',
  find: userId =>
    safely('plan_ended_unclear', async () => {
      const { data: plans, error } = await paymentPlanSubscriptionRepository.listEndedUnclearWithOpenPeriods(
        userId,
        PLAN_ENDED_UNCLEAR
      );
      if (error) throw error;
      if (!plans || plans.length === 0) return [];

      const contactIds = [...new Set(plans.map(plan => plan.contact_id).filter((id): id is string => Boolean(id)))];
      const { data: people } = contactIds.length
        ? await crmContactRepository.listBasic(userId, { ids: contactIds })
        : { data: [] };
      const named = new Map((people ?? []).map(person => [person.id, personName(person)]));

      return plans.flatMap((plan): GapItem[] => {
        if (!plan.contact_id) {
          // Every gap row is about a person; a plan with no client cannot be one.
          logger.warn({ planId: plan.id }, 'Plan Stripe ended has no client; not shown');
          return [];
        }
        return [
          {
            contactId: plan.contact_id,
            name: named.get(plan.contact_id) ?? 'Someone',
            since: plan.cancelled_at ?? new Date().toISOString(),
            entityId: plan.id,
            value: plan.open_amount,
            currency: plan.currency ?? undefined,
            contextKey: 'gaps.context.plan_ended_unclear',
          },
        ];
      });
    }),
};

const heldForApproval: GapDefinition = {
  id: 'held_for_approval',
  blocksOn: 'owner',
  staleAfterHours: 0,
  action: null,
  find: (userId, now) =>
    safely('held_for_approval', async () => {
      const { data: rows, error } = await clientSendDecisionRepository.listForNeedsYou(userId, now);
      if (error) throw error;
      if (!rows || rows.length === 0) return [];

      const contactIds = [...new Set(rows.map(row => row.contact_id).filter((id): id is string => Boolean(id)))];
      const { data: people } = contactIds.length
        ? await crmContactRepository.listBasic(userId, { ids: contactIds })
        : { data: [] };
      const named = new Map((people ?? []).map(person => [person.id, personName(person)]));

      return rows
        .map(row => heldItemFrom(row, row.contact_id ? named.get(row.contact_id) : null))
        .filter((item): item is GapItem => item !== null);
    }),
};

export const GAP_DEFINITIONS: GapDefinition[] = [
  enquiryUnanswered,
  clientReplyWaiting,
  quoteUnwritten,
  quoteUnsent,
  intakeOutstanding,
  quoteAwaitingClient,
  invoiceUnpaid,
  /* Raised but never sent: the bill the client was never asked for. */
  invoiceUnsent,
  stageAwaitingCompletion,
  meetingUpcoming,
  bookingCancelled,
  refundRequested,
  bookingRefunded,
  meetingUnmarked,
  meetingAutoCompleted,
  quoteDeadlineUnanswered,
  /* The far side of the one above: the deadline has passed and only the owner
     can put the price back. See `quoteExpired`. */
  quoteExpired,
  bookingUnbilled,
  deliveryUnconfirmed,
  /* The only row here about the CLIENT's conduct rather than the owner's. */
  clientNeedsAWord,
  /* Slice 7: a send the gate held for the owner's OK (A2-R4). */
  heldForApproval,
  /* Money fix B #6A: a refund whose end the owner was not shown. */
  refundNotCompleted,
  /* Money fix A-F3: a card plan Stripe ended, reason unclear; keep billing or close? */
  planEndedUnclear,
];

/* ------------------------------------------------------------------ helpers */

/**
 * Split an id list into request-sized pieces.
 *
 * An `in.()` filter travels in the URL, so a couple of hundred UUIDs is several
 * kilobytes of query string and eventually a request the server rejects
 * outright. A rejected query here is not a smaller card — `safely` turns it
 * into an EMPTY one, so the busiest accounts would be the ones told nothing is
 * outstanding. Chunking costs a round trip and removes the ceiling.
 */
/**
 * How far apart an agent's runs are, from its cron, for the cadences the
 * catalogue offers (`CADENCE_CRON`). Null for any other cron: the card then
 * names the earliest allowed moment rather than guessing a run.
 */
function runStepMs(cron: string | null): number | null {
  const DAY = 86_400_000;
  const steps: Record<string, number> = {
    [CADENCE_CRON.daily]: DAY,
    [CADENCE_CRON.every_3_days]: 3 * DAY,
    [CADENCE_CRON.weekly]: 7 * DAY,
    [CADENCE_CRON.fortnightly]: 14 * DAY,
    [CADENCE_CRON.monthly]: 30 * DAY,
  };
  return cron && steps[cron] !== undefined ? steps[cron] : null;
}

/** The first run at or after `earliest`: `nextRun`, or the run after it. */
function firstRunOnOrAfter(nextRunMs: number, stepMs: number | null, earliestMs: number): number {
  if (earliestMs <= nextRunMs) return nextRunMs;
  if (!stepMs) return earliestMs;
  return nextRunMs + Math.ceil((earliestMs - nextRunMs) / stepMs) * stepMs;
}

/**
 * The booking columns `meetingFacts` falls back to, from a row whatever its
 * inferred type. Explicit, so a select that stops naming a column shows here
 * as a missing value rather than a silent `undefined` deep in a helper.
 */
function clockOf(row: Record<string, unknown>): {
  id: string;
  start_time: string | null;
  end_time: string | null;
  meeting_status: string | null;
  outcome_by: string | null;
  outcome_at: string | null;
} {
  return {
    id: row.id as string,
    start_time: (row.start_time as string | null | undefined) ?? null,
    end_time: (row.end_time as string | null | undefined) ?? null,
    meeting_status: (row.meeting_status as string | null | undefined) ?? null,
    outcome_by: (row.outcome_by as string | null | undefined) ?? null,
    outcome_at: (row.outcome_at as string | null | undefined) ?? null,
  };
}

/** Meetings already in hand, grouped as `readMeetingsForBookings` would. */
function groupMeetings(meetings: MeetingFact[]): Map<string, MeetingFact[]> {
  const out = new Map<string, MeetingFact[]>();
  for (const meeting of meetings) {
    const list = out.get(meeting.bookingId) ?? [];
    list.push(meeting);
    out.set(meeting.bookingId, list);
  }
  for (const list of out.values()) list.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return out;
}

function chunked(ids: string[], size = 50): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/** Payments that actually went through, by whichever column links them. */
async function settledPayments(
  userId: string,
  column: 'booking_id' | 'invoice_id',
  ids: string[]
): Promise<Record<string, unknown>[]> {
  const { data } = await supabaseServer
    .from('payment_transactions')
    .select('id, booking_id, invoice_id, amount, refunded_amount, currency, paid_at, created_at, payment_method')
    .eq('user_id', userId)
    .eq('status', 'succeeded')
    .in(column, ids);

  return (data || []) as Record<string, unknown>[];
}

/**
 * Bookings whose owner has said a refunded appointment is still going ahead.
 *
 * One marker, two readers: this gap stops asking, and `meeting_upcoming` lets
 * the client's reminder resume. Written by
 * `POST /api/scheduling/bookings/[id]/keep-after-refund`, which records the
 * decision as an activity rather than changing a booking column — there is no
 * column for "the owner thought about this", and inventing one to hold an
 * answer would be a migration for a sentence.
 */
/**
 * The bookings whose money the owner has decided to keep.
 *
 * The mirror of `keptAfterRefund`, recorded by
 * `POST /api/scheduling/bookings/[id]/keep-payment`, and read here for the
 * same reason: a decision the owner has already made must stop the card asking
 * for it. A forfeited deposit inside its cancellation window is an ordinary
 * answer, and until this existed the one row on the card that could not be
 * dismissed was the one about money.
 */
async function keptThePayment(userId: string, bookingIds: string[]): Promise<Set<string>> {
  if (bookingIds.length === 0) return new Set();

  const { data } = await supabaseServer
    .from('crm_activities')
    .select('source_entity_id')
    .eq('user_id', userId)
    .eq('activity_type', 'booking_payment_kept')
    .in('source_entity_id', bookingIds);

  return new Set((data || []).map(row => row.source_entity_id as string).filter(Boolean));
}

async function keptAfterRefund(userId: string, bookingIds: string[]): Promise<Set<string>> {
  if (bookingIds.length === 0) return new Set();

  const { data } = await supabaseServer
    .from('crm_activities')
    .select('source_entity_id')
    .eq('user_id', userId)
    .eq('activity_type', 'booking_refund_kept')
    .in('source_entity_id', bookingIds);

  return new Set((data || []).map(row => row.source_entity_id as string).filter(Boolean));
}

/**
 * Who has already been answered or has booked. Both mean "not waiting".
 *
 * The verdict is `answeredEnquiryIds` (OD-9): the same function the age-out
 * and `sales_stalled` use, so the three cannot disagree about one person. Only
 * answer types are read, so an arrival row cannot reach it.
 */
async function answeredOrBooked(
  userId: string,
  enquiries: Array<{ id: string; created_at: string | null }>
): Promise<Set<string>> {
  if (enquiries.length === 0) return new Set();
  const contactIds = enquiries.map(e => e.id);

  const [replied, booked] = await Promise.all([
    supabaseServer
      .from('crm_activities')
      .select('contact_id, activity_type, activity_date')
      .eq('user_id', userId)
      .in('contact_id', contactIds)
      .in('activity_type', [...ANSWERED_ACTIVITIES])
      .limit(1000),
    supabaseServer
      .from('scheduling_bookings')
      .select('contact_id')
      .eq('user_id', userId)
      .in('contact_id', contactIds)
      .limit(1000),
  ]);

  /* Logged, as `enquiryClosedStageKeys` does. An unreadable answer read clears
     nobody, so the card can only over-report (SA F-2a comment 3). */
  if (replied.error) {
    logger.warn({ err: replied.error, userId }, 'Could not read enquiry answers; treating none as answered');
  }
  if (booked.error) {
    logger.warn({ err: booked.error, userId }, 'Could not read enquiry bookings; treating none as booked');
  }

  return answeredEnquiryIds(
    enquiries,
    (replied.data || []) as Array<{ contact_id: string | null; activity_type: string | null; activity_date: string | null }>,
    (booked.data || []).map(r => r.contact_id as string).filter(Boolean)
  );
}

/**
 * This owner's stage keys whose type closes an enquiry (OD-10).
 *
 * An unreadable stage list is an empty one: nobody is dropped, so the card can
 * only over-report, never hide a person still waiting.
 */
async function enquiryClosedStageKeys(userId: string): Promise<Set<string>> {
  const { data, error } = await supabaseServer
    .from('crm_pipeline_stages')
    .select('stage_key')
    .eq('user_id', userId)
    .in('stage_type', [...ENQUIRY_CLOSED_STAGE_TYPES]);
  if (error) {
    logger.warn({ err: error, userId }, 'Could not read stage types for unanswered enquiries; dropping none');
    return new Set();
  }
  return new Set((data || []).map(r => String(r.stage_key)));
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function daysAgo(now: Date, days: number): string {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

function hoursAgo(now: Date, hours: number): string {
  return new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString();
}

function daysFromNow(now: Date, days: number): string {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}
