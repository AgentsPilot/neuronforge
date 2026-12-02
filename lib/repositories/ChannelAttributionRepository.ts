/**
 * Reads lead attribution and the business outcomes each lead produced.
 *
 * The value of this data is that it answers "which channel brings me paying
 * clients" using AgentPilot's own bookings and revenue, rather than a social
 * platform's self-reported conversion count.
 *
 * Attribution model: first-touch cohort. A lead is counted in the window it was
 * acquired, together with every booking and payment it has produced since —
 * including revenue that landed after the window closed. A June ad can produce
 * August revenue, and crediting that to August's channel mix would be wrong.
 * `mergeAttributionMetadata` already preserves the original capture, so the
 * stored attribution is first-touch by construction.
 */

import { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { supabaseServer } from '@/lib/supabaseServer';

const logger = createLogger({ service: 'ChannelAttributionRepository' });

export interface AttributedContact {
  id: string;
  created_at: string;
  referrer_domain: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  /**
   * Where a lead came from when there is no referrer and no utm to read — the
   * mailbox channel writes its marker here, on `.via`.
   *
   * The select below has always fetched this column; the interface simply did
   * not declare it, so the one consumer had to cast and the cast was the only
   * type error in the repository. Declared rather than removed: dropping the
   * column from the select would make the mailbox channel invisible on the card
   * that exists to say where clients come from.
   */
  source_metadata: Record<string, unknown> | null;
  /**
   * How the contact was created: `website_booking`, `website_form`, `booking`
   * (the owner's own booking dialog), `chat`, or null when the owner added
   * them by hand. The card falls back on it when there is no referrer and no
   * utm, which is most leads: see `contactChannel`.
   */
  source: string | null;
  /**
   * The contact's tags. The spreadsheet import has always tagged what it
   * files (`spreadsheet-import`), which is how contacts filed before it
   * recorded a `source` are still placed.
   */
  tags?: string[] | null;
}

export interface ContactOutcomes {
  /** contact_id -> number of non-cancelled bookings */
  bookingsByContact: Map<string, number>;
  /** contact_id -> revenue actually collected */
  revenueByContact: Map<string, number>;
  /**
   * contact_id -> everything asked for, paid or not.
   *
   * Always >= the collected figure. Kept separate so a channel that produced
   * work but no payment yet reads as "billed, not paid" instead of as nothing
   * at all — twelve sent invoices reported as ₪0 looked like a broken column.
   */
  billedByContact: Map<string, number>;
}

export interface ChannelAttributionResult<T> {
  data: T | null;
  error: Error | null;
}

export class ChannelAttributionRepository {
  constructor(private readonly supabase: SupabaseClient = supabaseServer) {}

  /**
   * Leads acquired in the window, with their raw attribution fields.
   * Channel resolution happens in `channelFromReferrer`, not here — the
   * repository stays a data-access layer with no business rules.
   */
  async findAttributedContacts(
    userId: string,
    since: string
  ): Promise<ChannelAttributionResult<AttributedContact[]>> {
    try {
      // No soft-delete filter: crm_contacts has no `status` or `deleted_at`
      // column — deletes are hard. Filtering on a non-existent column makes
      // PostgREST reject the whole query, which is what emptied this section.
      const { data, error } = await this.supabase
        .from('crm_contacts')
        .select(
          /* `source_metadata` carries the mailbox channel's own marker. Its
             leads have no referrer and no utm — the enquiry arrived as an
             email — so without this column they resolve to `direct` and the
             channel is invisible on the card that asks where clients come
             from. */
          'id, created_at, referrer_domain, utm_source, utm_medium, utm_campaign, source_metadata, source, tags'
        )
        .eq('user_id', userId)
        .gte('created_at', since);

      if (error) throw error;
      return { data: (data as AttributedContact[]) || [], error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to load attributed contacts');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The mailbox channel's own leads in the window, for counting per provider.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * NO SOFT-DELETE FILTER, AND THAT IS THE FIX.
   *
   * `crm_contacts` has no `deleted_at` column — deletes are hard — and the read
   * this replaced carried `.is('deleted_at', null)`. PostgREST rejects the
   * WHOLE query for one unknown column (42703, verified against the live
   * schema), the caller discarded the error and tallied the null result, so
   * every inbox channel reported zero leads for thirty days on all four
   * surfaces that ask. The same mistake had already emptied
   * `findAttributedContacts` once; its note above is the record of it.
   * ───────────────────────────────────────────────────────────────────────────
   *
   * Returns the marker column and nothing else: which provider each lead came
   * through is the caller's tally, not the repository's.
   */
  async findLeadsByVia(
    userId: string,
    since: string,
    via: string
  ): Promise<ChannelAttributionResult<Array<{ source_metadata: Record<string, unknown> | null }>>> {
    try {
      const { data, error } = await this.supabase
        .from('crm_contacts')
        .select('source_metadata')
        .eq('user_id', userId)
        .gte('created_at', since)
        .contains('source_metadata', { via });

      if (error) throw error;
      return { data: data ?? [], error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to load leads by via marker');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Bookings and revenue produced by the given contacts, optionally within a
   * window.
   *
   * Revenue deliberately avoids the double count that would follow from summing
   * transactions and paid invoices naively: an invoice paid through Stripe is
   * recorded in BOTH tables, linked by `payment_transactions.invoice_id`. We
   * take every succeeded transaction, then add only those paid invoices that no
   * transaction already accounts for.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * `since` SCOPES THE OUTCOMES, NOT THE PEOPLE.
   *
   * Without it this returns everything the contacts ever did, which made the
   * channel table report a cohort: "of the people who arrived in this window,
   * how much have they ever paid". On a seven-day window that is reliably zero,
   * because nobody pays the week they arrive — a real account showed an entire
   * revenue column of zeros while two clients acquired a month earlier were
   * paying steadily.
   *
   * With it, the question becomes "what arrived in this period, and which
   * channel brought the client who sent it", which is what an owner means and
   * is non-zero at every window.
   *
   * Dates: `paid_at` for an invoice and `created_at` for a transaction, each
   * being when the money moved rather than when the row was first written.
   * Bookings use `created_at`, when the booking was placed.
   * ─────────────────────────────────────────────────────────────────────────
   */
  async findOutcomesForContacts(
    userId: string,
    contactIds: string[],
    since?: string
  ): Promise<ChannelAttributionResult<ContactOutcomes>> {
    const empty: ContactOutcomes = {
      bookingsByContact: new Map(),
      revenueByContact: new Map(),
      billedByContact: new Map(),
    };

    if (contactIds.length === 0) {
      return { data: empty, error: null };
    }

    try {
      // `since` is applied per table on the column that marks when the thing
      // happened. Absent, every caller behaves exactly as before.
      let bookingsQuery = this.supabase
        .from('scheduling_bookings')
        .select('contact_id')
        .eq('user_id', userId)
        .in('contact_id', contactIds)
        .neq('status', 'cancelled');

      let transactionsQuery = this.supabase
        .from('payment_transactions')
        .select('contact_id, amount, invoice_id')
        .eq('user_id', userId)
        .in('contact_id', contactIds)
        .eq('status', 'succeeded');

      let invoicesQuery = this.supabase
        // Every invoice, not just the paid ones. A channel that produced
        // twelve unpaid invoices has produced something, and reporting it as
        // zero income made the column look broken rather than unpaid.
        .from('payment_invoices')
        .select('id, contact_id, amount, status, paid_at')
        .eq('user_id', userId)
        .in('contact_id', contactIds)
        .neq('status', 'cancelled');

      if (since) {
        bookingsQuery = bookingsQuery.gte('created_at', since);
        transactionsQuery = transactionsQuery.gte('created_at', since);
        /*
         * `paid_at`, not `created_at`: an invoice raised in August and settled
         * in October is October's money. An unpaid invoice has no `paid_at`, so
         * `or(...)` keeps it in by its creation date — it still counts toward
         * `billed`, which is what that column is for.
         */
        invoicesQuery = invoicesQuery.or(`paid_at.gte.${since},and(paid_at.is.null,created_at.gte.${since})`);
      }

      const [bookingsResult, transactionsResult, invoicesResult] = await Promise.all([
        bookingsQuery,
        transactionsQuery,
        invoicesQuery,
      ]);

      if (bookingsResult.error) throw bookingsResult.error;
      if (transactionsResult.error) throw transactionsResult.error;
      if (invoicesResult.error) throw invoicesResult.error;

      const bookingsByContact = new Map<string, number>();
      for (const booking of bookingsResult.data || []) {
        const id = (booking as { contact_id: string | null }).contact_id;
        if (!id) continue;
        bookingsByContact.set(id, (bookingsByContact.get(id) || 0) + 1);
      }

      const revenueByContact = new Map<string, number>();
      // Everything asked for, paid or not. Always >= revenueByContact.
      const billedByContact = new Map<string, number>();
      const invoicesAlreadyPaidByTransaction = new Set<string>();

      for (const tx of transactionsResult.data || []) {
        const { contact_id: id, amount, invoice_id } = tx as {
          contact_id: string | null;
          amount: number | string | null;
          invoice_id: string | null;
        };
        if (invoice_id) invoicesAlreadyPaidByTransaction.add(invoice_id);
        if (!id) continue;
        const value = Number(amount) || 0;
        revenueByContact.set(id, (revenueByContact.get(id) || 0) + value);
        billedByContact.set(id, (billedByContact.get(id) || 0) + value);
      }

      for (const invoice of invoicesResult.data || []) {
        const { id: invoiceId, contact_id, amount, status } = invoice as {
          id: string;
          contact_id: string | null;
          amount: number | string | null;
          status: string | null;
        };
        // Already counted as a transaction — adding it again would inflate both.
        if (invoicesAlreadyPaidByTransaction.has(invoiceId)) continue;
        if (!contact_id) continue;
        const value = Number(amount) || 0;

        billedByContact.set(contact_id, (billedByContact.get(contact_id) || 0) + value);
        // Only money that actually arrived counts as revenue.
        if (status === 'paid') {
          revenueByContact.set(contact_id, (revenueByContact.get(contact_id) || 0) + value);
        }
      }

      return { data: { bookingsByContact, revenueByContact, billedByContact }, error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to load contact outcomes');
      return { data: null, error: error as Error };
    }
  }
}

export const channelAttributionRepository = new ChannelAttributionRepository();
