/**
 * Proposals — the quote a client accepts before any money exists.
 *
 * Two things here are not ordinary CRUD and are the reason this file is worth
 * reading before changing it:
 *
 *  1. `send()` and `claimForAcceptance()` are CONDITIONAL updates. They move a
 *     proposal between states only from the state it is allowed to leave, and
 *     report whether they won. That is what makes acceptance safe against a
 *     double-clicked button, an email link opened twice, and a retried request.
 *
 *  2. `accepted_snapshot` is written once, at acceptance, and never touched
 *     again. It is the record of what was agreed; the live columns are only
 *     what the document currently says.
 */

import { supabaseServer } from '@/lib/supabaseServer';
import { createLogger } from '@/lib/logger';
import type { ProposalContent } from '@/lib/business-os/proposals/proposalContent';

const logger = createLogger({ service: 'ProposalRepository' });

export type ProposalStatus =
  | 'draft'
  | 'sent'
  | 'viewed'
  | 'accepted'
  | 'declined'
  | 'expired'
  | 'withdrawn'
  | 'superseded'
  /**
   * Agreed, started, and ended early.
   *
   * Terminal, like `withdrawn` and `superseded`, and deliberately NOT either of
   * them: `withdrawn` means the offer came off the table before anyone agreed,
   * so reusing it for a part-paid job would make the two indistinguishable in
   * the analytics `stop_reason` exists to feed. See
   * `20260928b_proposal_stopped_state.sql`.
   */
  | 'stopped';

/*
 * The stop-reason vocabulary lives in `lib/business-os/cancellationReasons`, not
 * here, because the dialog that collects it is a `'use client'` component and
 * CLAUDE.md rule 1 forbids importing a repository into one. Re-exported so
 * server code importing from this module keeps working, and so there is still
 * only one list.
 */
export { STOP_REASONS, type StopReason } from '@/lib/business-os/cancellationReasons';

/** How acceptance turns into money. */
export type PaymentShape =
  | { kind: 'single' }
  | { kind: 'installments'; count: number; frequency: 'weekly' | 'biweekly' | 'monthly' | 'quarterly' }
  | { kind: 'milestones'; stages: Array<{ label: string; percent: number }> };

/**
 * A PACKAGE: the meetings this quote sold, as explicit dates.
 *
 * Never a cadence rule ("weekly for six weeks"). A rule would have to be
 * expanded somewhere, and expanding it needs clash detection, time off, a
 * DST-correct step and a preview screen before the owner can trust what they
 * are sending — whereas six dates cost six date pickers. The dates are what was
 * AGREED, which is also what a dispute needs to read.
 *
 * `null` on every quote that is not a package, which is every quote written
 * before this existed.
 */
export interface PackageSessions {
  /** ISO instants, in the order the owner chose. `occurrence_number` follows it. */
  dates: string[];
  /** How long each meeting runs. Gives every meeting its end. */
  duration_minutes: number;
  /**
   * BILLED AFTER EACH MEETING, rather than up front.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The two ways a block is sold, and the only two this product offers:
   *
   *   absent / false → one invoice for the whole block on acceptance. The
   *     meetings are `pending` until it is paid, which is what holds the hours
   *     without telling the client they are confirmed.
   *
   *   true → nothing is due on acceptance. The meetings are `confirmed`, and
   *     each one carries a stage of its own that is billed when the owner marks
   *     it as held.
   *
   * WHY IT LIVES HERE and not in `payment_shape`. The shape stays
   * `milestones` — N stages, all manual — so every existing reader keeps
   * working: the email lists stages, the client's page lists them, the Money
   * page shows them. What this flag says is a fact about the PACKAGE ("the
   * stages are its meetings"), and it is the only thing that distinguishes two
   * sessions sold per-session from two sessions sold deposit-and-balance, which
   * are identical as payment shapes.
   * ───────────────────────────────────────────────────────────────────────────
   */
  bill_per_session?: boolean;
}

export interface Proposal {
  id: string;
  user_id: string;
  contact_id: string;
  service_id: string | null;
  /**
   * The request this quote answers.
   *
   * Null for quotes raised outside a booking. Matching on `service_id` alone
   * attached every quote for a service to every booking of it, so a second
   * request from the same client opened showing the first job already accepted.
   */
  booking_id: string | null;
  /**
   * The proposal document, when one was attached.
   *
   * Per VERSION, not per proposal chain: a revision that changes the scope
   * carries its own file, and the superseded version keeps the one it was
   * actually sent with.
   */
  document_id: string | null;
  /** Days to pay, agreed on this quote. Null inherits the business default. */
  payment_terms_days: number | null;
  title: string;
  description: string | null;
  currency: string;
  total: number;
  prices_include_tax: boolean;
  tax_rate: number | null;
  tax_label: string | null;
  status: ProposalStatus;
  valid_until: string | null;
  /** When the owner last gave a lapsed quote a new date; null if never. */
  extended_at?: string | null;
  payment_shape: PaymentShape;
  /** The meetings sold, for a package. Null for an ordinary quote. */
  sessions: PackageSessions | null;
  /**
   * The container booking this accepted quote created, for a package.
   *
   * Points FORWARDS, at what acceptance produced — unlike `booking_id` above,
   * which points back at the consultation the quote came out of. Null until
   * accepted, and on every quote that is not a package.
   */
  package_booking_id: string | null;
  decline_reason: string | null;
  decline_note: string | null;
  /** Why an accepted job ended early. One of `STOP_REASONS`, or null if unknown. */
  stop_reason: string | null;
  /** The owner's own sentence about it. Never a substitute for `stop_reason`. */
  stop_note: string | null;
  /** When the remaining stages were called off. Not `updated_at`. */
  stopped_at: string | null;
  supersedes_id: string | null;
  /**
   * The breakdown explaining `total`, when the owner built one.
   *
   * NULL on every quote written before 2026-11-10, and on every one from an
   * owner who prices a job as a single figure. Read by the document renderer
   * and the PDF; by nothing else.
   */
  content: ProposalContent | null;
  /** Whether Approve is gated on a signature. Decline never is. */
  requires_signature: boolean;
  accepted_snapshot: Record<string, unknown> | null;
  created_invoice_id: string | null;
  created_plan_id: string | null;
  sent_at: string | null;
  viewed_at: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProposalInsert {
  user_id: string;
  contact_id: string;
  booking_id?: string | null;
  document_id?: string | null;
  payment_terms_days?: number | null;
  service_id?: string | null;
  title: string;
  description?: string | null;
  currency?: string;
  total: number;
  prices_include_tax?: boolean;
  tax_rate?: number | null;
  tax_label?: string | null;
  valid_until?: string | null;
  payment_shape?: PaymentShape;
  /**
   * A package's meetings. Requires `service_id`: the meetings are bookings, and
   * `scheduling_bookings.service_id` is NOT NULL.
   */
  sessions?: PackageSessions | null;
  supersedes_id?: string | null;
  /**
   * The optional breakdown explaining `total` — JSON on the row, not a file.
   *
   * Null on every quote priced the way they always have been. Nothing in this
   * repository filters, sorts or searches on it: it is written here and read
   * by the two surfaces that render it.
   */
  content?: ProposalContent | null;
  /** Gate Approve behind a typed name and an agreement. Decline never gates. */
  requires_signature?: boolean;
}

export interface RepositoryResult<T> {
  data: T | null;
  error: Error | null;
}

/** States a proposal can still be acted on from. */
export const OPEN_PROPOSAL_STATUSES: ProposalStatus[] = ['draft', 'sent', 'viewed'];

/**
 * States a quote must be CLOSED from when the job it belongs to is called off.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WIDER THAN `OPEN_PROPOSAL_STATUSES`, AND DELIBERATELY SO.
 *
 * An expired quote is not open — the client cannot accept it, and `listOpen`
 * is right to leave it out. But it is not CLOSED either, and calling off the
 * job was the business deciding it never will be. Borrowing the open list here
 * meant a lapsed quote survived the cancellation untouched.
 *
 * What that cost, seen live: the job drawer read "Called off · Closed. Not
 * proceeding" while the row still said `expired`, so the `quote_expired` gap
 * went on finding it and Needs You kept offering the one action that gap has —
 * "Give it more time". Pressing it would have put a price back on the table
 * for work the owner had just killed, emailed the client that the quote was
 * open again, and let them accept it, raising an invoice for a job nobody
 * intends to do. That is the exact scenario `cancelBooking`'s own cascade note
 * says it exists to prevent.
 *
 * `accepted` stays off this list: money has been created against it, and
 * `stopAccepted` is its path.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const CLOSEABLE_ON_CANCEL_STATUSES: ProposalStatus[] = [
  ...OPEN_PROPOSAL_STATUSES,
  'expired',
];

export class ProposalRepository {
  constructor(private supabase = supabaseServer) {}

  async create(input: ProposalInsert): Promise<RepositoryResult<Proposal>> {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .insert({ ...input, status: 'draft' })
        .select('*')
        .single();

      if (error) throw error;
      return { data: data as Proposal, error: null };
    } catch (error) {
      logger.error({ err: error, userId: input.user_id }, 'Failed to create proposal');
      return { data: null, error: error as Error };
    }
  }

  async findById(id: string, userId: string): Promise<RepositoryResult<Proposal>> {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .select('*')
        .eq('id', id)
        .eq('user_id', userId)
        .maybeSingle();

      if (error) throw error;
      return { data: (data as Proposal) ?? null, error: null };
    } catch (error) {
      logger.error({ err: error, id, userId }, 'Failed to read proposal');
      return { data: null, error: error as Error };
    }
  }

  /**
   * By id alone, for the public accept page.
   *
   * ⟨unscoped-by-design⟩ — the caller holds a signed token naming this exact
   * proposal, which is the authorisation. Every other read is user-scoped.
   */
  async findByIdForToken(id: string): Promise<RepositoryResult<Proposal>> {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return { data: (data as Proposal) ?? null, error: null };
    } catch (error) {
      logger.error({ err: error, id }, 'Failed to read proposal by token');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The version of this quote that is live now.
   *
   * A revision does not reuse the old row — it is a NEW proposal carrying
   * `supersedes_id`, with its own token in its own email. So a client who goes
   * back to the first message holds a link to a retired quote, and following it
   * used to end at "this offer has been replaced" with nowhere to go. That is
   * the message a business sends to someone who is still interested enough to
   * come back and look.
   *
   * Walking FORWARD along `supersedes_id` lands them on the offer that stands.
   * Safe to do unscoped for the same reason `findByIdForToken` is: a successor
   * is by construction the same business's replacement quote to the same
   * client, addressed to the person already holding the signed link.
   *
   * ⟨unscoped-by-design⟩ — see `findByIdForToken`.
   */
  async currentInChain(id: string): Promise<RepositoryResult<Proposal>> {
    try {
      let currentId = id;
      let current: Proposal | null = null;

      /*
       * Bounded, not `while (true)`.
       *
       * The chain is a linked list built by an API that only ever appends, so a
       * cycle should be impossible — but this runs unauthenticated on a public
       * page, and "should be impossible" is not a reason to let a stranger's
       * request spin the database forever. Ten revisions of one quote is
       * already an unusual negotiation.
       */
      for (let hop = 0; hop < 10; hop++) {
        const { data, error } = await this.supabase
          .from('proposals')
          .select('*')
          .eq('id', currentId)
          .maybeSingle();

        if (error) throw error;
        if (!data) break;
        current = data as Proposal;

        // Its replacement, if one was ever sent. Drafts are skipped: a revision
        // the owner is still writing is not something to show the client.
        const { data: next, error: nextError } = await this.supabase
          .from('proposals')
          .select('*')
          .eq('supersedes_id', currentId)
          .neq('status', 'draft')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (nextError) throw nextError;
        if (!next) break;

        currentId = (next as Proposal).id;
      }

      return { data: current, error: null };
    } catch (error) {
      logger.error({ err: error, id }, 'Failed to resolve the current proposal');
      return { data: null, error: error as Error };
    }
  }

  async listByContact(contactId: string, userId: string): Promise<RepositoryResult<Proposal[]>> {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .select('*')
        .eq('user_id', userId)
        .eq('contact_id', contactId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return { data: (data as Proposal[]) || [], error: null };
    } catch (error) {
      logger.error({ err: error, contactId, userId }, 'Failed to list proposals');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The newest proposal raised for one booking, or null where none was.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Added for the meeting-cancellation email, which has to tell the client what
   * is NOT cancelled — and the true sentence differs by where the quote stands:
   * still coming, already with them, or already accepted. Getting it wrong
   * tells somebody holding a quote that it is on its way.
   *
   * Newest first and one row: a renegotiation is a CHAIN of proposals, and the
   * current one is what the client is actually holding.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async latestForBooking(
    bookingId: string,
    userId: string
  ): Promise<RepositoryResult<Proposal | null>> {
    try {
      /*
       * ───────────────────────────────────────────────────────────────────────
       * EITHER WAY A QUOTE IS ATTACHED TO A BOOKING.
       *
       * `booking_id` is the consultation a quote came OUT of. A package has no
       * such booking — it is sold without one — and is linked instead by
       * `package_booking_id`, the purchase the acceptance created.
       *
       * Asking only the first column meant a caller holding a package's
       * purchase found no quote at all. What that cost: cancelling one session
       * told the client "a quote will not follow" about a package whose quote
       * they had already accepted, instead of "the work goes ahead exactly as
       * agreed" — which is the true and reassuring thing to say when five of
       * their six sessions are untouched.
       * ───────────────────────────────────────────────────────────────────────
       */
      const { data, error } = await this.supabase
        .from('proposals')
        .select('*')
        .eq('user_id', userId)
        .or(`booking_id.eq.${bookingId},package_booking_id.eq.${bookingId}`)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return { data: (data as Proposal | null) ?? null, error: null };
    } catch (error) {
      logger.error({ err: error, bookingId, userId }, 'Failed to read the booking proposal');
      return { data: null, error: error as Error };
    }
  }

  /** Everything still awaiting a decision, for the dashboard and the briefing. */
  async listOpen(userId: string): Promise<RepositoryResult<Proposal[]>> {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .select('*')
        .eq('user_id', userId)
        .in('status', OPEN_PROPOSAL_STATUSES)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return { data: (data as Proposal[]) || [], error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to list open proposals');
      return { data: null, error: error as Error };
    }
  }

  /** Editable only while it is a draft — sending freezes the terms. */
  async updateDraft(
    id: string,
    userId: string,
    patch: Partial<ProposalInsert>
  ): Promise<RepositoryResult<Proposal>> {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId)
        .eq('status', 'draft')
        .select('*')
        .maybeSingle();

      if (error) throw error;
      return { data: (data as Proposal) ?? null, error: null };
    } catch (error) {
      logger.error({ err: error, id, userId }, 'Failed to update draft');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Send it, and freeze the terms.
   *
   * Conditional on `draft`, so pressing send twice sends once. Returns null
   * when the row was already sent rather than treating that as an error — the
   * caller's job is to not send a second email, not to explain a race.
   */
  async send(id: string, userId: string): Promise<RepositoryResult<Proposal>> {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .update({ status: 'sent', sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId)
        .eq('status', 'draft')
        .select('*')
        .maybeSingle();

      if (error) throw error;
      return { data: (data as Proposal) ?? null, error: null };
    } catch (error) {
      logger.error({ err: error, id, userId }, 'Failed to send proposal');
      return { data: null, error: error as Error };
    }
  }

  /** First open of the link. Never moves it backwards from a decision. */
  async markViewed(id: string): Promise<void> {
    try {
      await this.supabase
        .from('proposals')
        .update({ status: 'viewed', viewed_at: new Date().toISOString() })
        .eq('id', id)
        .eq('status', 'sent');
    } catch (error) {
      // A missed view flag is not worth failing the page the client is reading.
      logger.warn({ err: error, id }, 'Could not mark proposal viewed');
    }
  }

  /**
   * Take exclusive ownership of accepting this proposal.
   *
   * THE most important method here. Acceptance goes on to create a plan,
   * instalments, an invoice and possibly a Stripe object — and doing that twice
   * charges a client twice for one agreement.
   *
   * The database allows `sent`/`viewed` → `accepted` exactly once. The winner
   * gets the row back and does the work; everyone else gets null and shows the
   * same finished result. That is the whole guarantee, and it lives here rather
   * than in the route so no future caller can re-implement it more loosely.
   */
  async claimForAcceptance(id: string): Promise<RepositoryResult<Proposal>> {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .update({ status: 'accepted', decided_at: new Date().toISOString() })
        .eq('id', id)
        .in('status', ['sent', 'viewed'])
        .select('*')
        .maybeSingle();

      if (error) throw error;
      return { data: (data as Proposal) ?? null, error: null };
    } catch (error) {
      logger.error({ err: error, id }, 'Failed to claim proposal for acceptance');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Record what was agreed, and what it produced.
   *
   * Separate from the claim so that a failure while creating the money leaves a
   * proposal marked accepted with no snapshot — visibly half-done and
   * recoverable — rather than an un-accepted proposal with invoices against it.
   */
  async recordAcceptance(
    id: string,
    snapshot: Record<string, unknown>,
    created: { invoiceId?: string | null; planId?: string | null; packageBookingId?: string | null }
  ): Promise<void> {
    try {
      await this.supabase
        .from('proposals')
        .update({
          accepted_snapshot: snapshot,
          created_invoice_id: created.invoiceId ?? null,
          created_plan_id: created.planId ?? null,
          /*
           * The package this acceptance created, for a quote that sold several
           * meetings. It is what lets the PAYMENT find them: the up-front
           * scenario leaves the meetings `pending` until the money lands, and
           * the chain from a settled invoice runs
           * `created_invoice_id` → proposal → here → the children.
           */
          package_booking_id: created.packageBookingId ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id);
    } catch (error) {
      logger.error({ err: error, id }, 'Could not record what acceptance produced');
    }
  }

  /**
   * Declined — which returns the work to the owner rather than ending it.
   *
   * Conditional for the same reason as acceptance: a client who taps twice has
   * declined once, and the owner should see one decline with one reason.
   */
  async decline(
    id: string,
    reason: string,
    note?: string
  ): Promise<RepositoryResult<Proposal>> {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .update({
          status: 'declined',
          decline_reason: reason,
          decline_note: note || null,
          decided_at: new Date().toISOString(),
        })
        .eq('id', id)
        .in('status', ['sent', 'viewed'])
        .select('*')
        .maybeSingle();

      if (error) throw error;
      return { data: (data as Proposal) ?? null, error: null };
    } catch (error) {
      logger.error({ err: error, id }, 'Failed to decline proposal');
      return { data: null, error: error as Error };
    }
  }

  /** The old version steps aside for a revision; its link stops accepting. */
  /**
   * Take a quote off the table.
   *
   * NOT a delete: the quote stands as the record of what was offered, and the
   * client may still be holding the email. What this stops is ACCEPTANCE —
   * `claimForAcceptance` only claims a proposal that is `sent` or `viewed`, so
   * moving it to `withdrawn` makes the link inert without pretending the offer
   * never happened.
   *
   * Conditional on the current status for the same reason `send` is: an already
   * accepted quote must not be retractable, because money has been created
   * against it. Returns null when it was not withdrawable, and the caller says
   * so rather than reporting a success nobody got.
   */
  async withdraw(id: string, userId: string): Promise<RepositoryResult<Proposal>> {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .update({ status: 'withdrawn', updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId)
        .in('status', ['draft', 'sent', 'viewed'])
        .select('*')
        .maybeSingle();

      if (error) throw error;
      return { data: (data as Proposal) ?? null, error: null };
    } catch (error) {
      logger.error({ err: error, id }, 'Failed to withdraw proposal');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Which of these bookings came from a quote the client accepted, and when.
   *
   * For the Money page's order timeline, whose first step is "Quote accepted"
   * when there was one. One SELECT per 100 ids (normally one in all), owner
   * scoped, matching either column the way `latestForBooking` does: a quote's
   * `booking_id` is the job it was written for, `package_booking_id` the
   * package its acceptance created. `.or()` is legal on a SELECT (see the note
   * on `findAcceptedForBooking`).
   *
   * `stopped` counts too: a stopped quote was accepted first, and the order
   * still came from it. Returns booking id → `decided_at`.
   */
  async findAcceptedQuoteDates(
    userId: string,
    bookingIds: string[]
  ): Promise<RepositoryResult<Map<string, string | null>>> {
    const ids = [...new Set(bookingIds.filter(Boolean))];
    const found = new Map<string, string | null>();
    if (ids.length === 0) return { data: found, error: null };

    try {
      for (let at = 0; at < ids.length; at += 100) {
        const list = ids.slice(at, at + 100).join(',');
        const { data, error } = await this.supabase
          .from('proposals')
          .select('booking_id, package_booking_id, decided_at')
          .eq('user_id', userId)
          .in('status', ['accepted', 'stopped'])
          .or(`booking_id.in.(${list}),package_booking_id.in.(${list})`);

        if (error) throw error;
        for (const row of (data ?? []) as Array<{
          booking_id: string | null;
          package_booking_id: string | null;
          decided_at: string | null;
        }>) {
          for (const id of [row.booking_id, row.package_booking_id]) {
            if (id && !found.has(id)) found.set(id, row.decided_at ?? null);
          }
        }
      }
      return { data: found, error: null };
    } catch (error) {
      logger.error({ err: error, userId, count: ids.length }, 'Failed to read accepted quotes for bookings');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The ACCEPTED quotes attached to a booking, either way round.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * TWO EQUALITY READS, MERGED BY ID — not one `.or()`.
   *
   * A quote has two bookings: `booking_id` is the job it was written for,
   * `package_booking_id` is the package its acceptance created, and either
   * should find it. The caller needs the ids so it can stop them by id, because
   * PostgREST accepts an `or` filter on a SELECT and REJECTS it on an UPDATE,
   * with the misleading "column proposals.booking_id does not exist":
   *
   *   SELECT .or(booking_id…)   ok
   *   UPDATE .eq(booking_id…)   ok
   *   UPDATE .or(booking_id…)   ERROR: column proposals.booking_id does not exist
   *
   * Verified against this project's PostgREST on supabase-js 2.75.1. Written as
   * two reads rather than the legal `.or()` SELECT purely to keep find-then-act
   * obvious at a glance; `latestForBooking` above uses the `.or()` form for the
   * same two columns where it reads alone.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async findAcceptedForBooking(
    bookingId: string,
    userId: string
  ): Promise<RepositoryResult<Array<{ id: string; package_booking_id: string | null }>>> {
    try {
      const results = await Promise.all(
        (['booking_id', 'package_booking_id'] as const).map(column =>
          this.supabase
            .from('proposals')
            .select('id, package_booking_id')
            .eq('user_id', userId)
            .eq(column, bookingId)
            .eq('status', 'accepted')
        )
      );

      const failed = results.find(result => result.error);
      if (failed?.error) throw failed.error;

      /* One quote can match on both columns; `id` is what de-duplicates it. */
      const merged = [
        ...new Map(
          results
            .flatMap(result => result.data ?? [])
            .map(row => [row.id as string, row as { id: string; package_booking_id: string | null }])
        ).values(),
      ];

      return { data: merged, error: null };
    } catch (error) {
      logger.error({ err: error, bookingId, userId }, 'Failed to read the accepted quotes for a booking');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Stop accepted quotes by id, recording why.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * CONDITIONAL ON `accepted`, which does three things at once:
   *   - makes a second press a no-op instead of rewriting `stopped_at`
   *   - refuses a quote that was never agreed; `withdraw` owns those, and is
   *     scoped to draft | sent | viewed for exactly that reason
   *   - cannot clobber `declined`, `expired`, `withdrawn` or `superseded`
   *
   * Returns `package_booking_id` so the work the quote SOLD can be stopped with
   * it — the caller's cascade needs it and cannot find it afterwards.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async stopAccepted(
    ids: string[],
    userId: string,
    stop: { reason?: string | null; note?: string | null }
  ): Promise<RepositoryResult<Array<{ id: string; package_booking_id: string | null }>>> {
    if (ids.length === 0) return { data: [], error: null };

    try {
      const now = new Date().toISOString();
      const { data, error } = await this.supabase
        .from('proposals')
        .update({
          status: 'stopped',
          stop_reason: stop.reason ?? null,
          // Trimmed to null: an empty textarea must not store '' and read as a
          // note that exists but says nothing.
          stop_note: stop.note?.trim() || null,
          stopped_at: now,
          updated_at: now,
        })
        .eq('user_id', userId)
        .in('id', ids)
        .eq('status', 'accepted')
        .select('id, package_booking_id');

      if (error) throw error;
      return {
        data: (data ?? []) as Array<{ id: string; package_booking_id: string | null }>,
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, userId, count: ids.length }, 'Failed to stop the accepted quotes');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The quotes written for this booking that SOLD a package.
   *
   * Looked up by `booking_id` ALONE, deliberately: that is the direction the
   * cancellation cascade runs. Cancelling the package itself finds no quote by
   * that column and so cannot turn round and cancel anything, which is what
   * keeps the cascade from recursing.
   */
  async findPackageQuotesForBooking(
    bookingId: string,
    userId: string
  ): Promise<RepositoryResult<Array<{ id: string; package_booking_id: string | null }>>> {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .select('id, package_booking_id')
        .eq('user_id', userId)
        .eq('booking_id', bookingId)
        .not('package_booking_id', 'is', null);

      if (error) throw error;
      return {
        data: (data ?? []) as Array<{ id: string; package_booking_id: string | null }>,
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, bookingId, userId }, 'Failed to read the package quotes for a booking');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Withdraw every quote for a booking that the call-off should close, and say
   * how many.
   *
   * `CLOSEABLE_ON_CANCEL_STATUSES`, which is the open states PLUS `expired` —
   * see the note on that constant for why a lapsed quote has to be closed here
   * and what it cost when it was not. An accepted quote is deliberately absent,
   * because money was created against it; `stopAccepted` is the path for those.
   * Withdrawn rather than deleted: the quote and its price stay in the client's
   * history, which is the record of why this did not happen.
   */
  async withdrawOpenForBooking(
    bookingId: string,
    userId: string
  ): Promise<RepositoryResult<string[]>> {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .update({ status: 'withdrawn', updated_at: new Date().toISOString() })
        .eq('user_id', userId)
        .eq('booking_id', bookingId)
        .in('status', CLOSEABLE_ON_CANCEL_STATUSES)
        .select('id');

      if (error) throw error;
      return { data: (data ?? []).map(row => row.id as string), error: null };
    } catch (error) {
      logger.error({ err: error, bookingId, userId }, 'Failed to withdraw the open quotes for a booking');
      return { data: null, error: error as Error };
    }
  }

  async markSuperseded(id: string, userId: string): Promise<void> {
    try {
      await this.supabase
        .from('proposals')
        .update({ status: 'superseded', updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId)
        .in('status', ['sent', 'viewed', 'declined']);
    } catch (error) {
      logger.error({ err: error, id }, 'Could not supersede the previous version');
    }
  }

  /**
   * The quote a stop is about to act on, read to prove it is this owner's.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * NOT `findById`, which is `select('*')`. That pulls `accepted_snapshot` and
   * every frozen tax field on a path that reads one column, on a table whose
   * rows carry the whole agreed quote.
   *
   * Read BEFORE anything is written, and the reason is the difference between
   * two failures that look alike. The update that follows is scoped by
   * `user_id` as well, so a stranger's proposal id writes nothing either way —
   * but without this read it reports success, which says "there was nothing
   * left to stop" where the truth is "that is not yours".
   *
   * Five columns, byte-faithful to the inline read this replaces. Only
   * `booking_id` is ever used; `status` and `title` are dead at the call site.
   * Narrowing them is a separate change, because dropping a column from a read
   * and moving the read are two different reviews.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async findStopTarget(
    id: string,
    userId: string
  ): Promise<
    RepositoryResult<{
      id: string;
      user_id: string;
      booking_id: string | null;
      status: string;
      title: string | null;
    }>
  > {
    try {
      const { data, error } = await this.supabase
        .from('proposals')
        .select('id, user_id, booking_id, status, title')
        .eq('id', id)
        .eq('user_id', userId)
        .maybeSingle();

      if (error) throw error;
      return {
        data: (data ?? null) as {
          id: string;
          user_id: string;
          booking_id: string | null;
          status: string;
          title: string | null;
        } | null,
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, id, userId }, 'Failed to read the quote a stop is about to act on');
      return { data: null, error: error as Error };
    }
  }
}

export const proposalRepository = new ProposalRepository();
