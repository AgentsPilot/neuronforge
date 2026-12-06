/**
 * How long her own work takes to move, hop by hop.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONLY HONEST WAY TO SAY "THIS IS SLOW"
 *
 * Nothing on the platform may claim an enquiry is slow to convert, because
 * there is no industry figure here to call it slow against and none will be
 * invented. Her OWN median is the one yardstick that is both available and
 * defensible: "your quotes used to be decided the same day and now take nine"
 * is a fact about her, derived from her rows, with no outside claim in it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE MEDIAN, AND WHY NOT THE MEAN
 *
 * One enquiry that sat untouched for a year moves a mean and tells her nothing
 * about a typical week. The median is what she would recognise.
 *
 * ZERO IS A MEASUREMENT. On the reporting account quotes are decided and
 * invoices settled the same day they are raised, so two of the four hops have a
 * median of 0.0 across 19 and 29 journeys. That is her history and it is
 * reported as measured — the alternative, treating 0 as missing, is the
 * fabricated-absence error this module corrects everywhere else, pointed the
 * other way.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * COUNTED IN JS, NOT IN SQL
 *
 * `percentile_cont` would do this in one statement and cannot be reached: all
 * database access goes through PostgREST, which has no percentile. Four small
 * reads and a sort is the shape available, and it keeps the rule in TypeScript
 * where a test can see it.
 *
 * @module lib/business-os/insight/learn/cycleTimes
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import type { CycleHop, CycleTime, CyclePart } from './types';

const logger = createLogger({ module: 'InsightLearnCycle' });

/**
 * Below this, a median is one or two journeys wearing a statistic's clothes.
 *
 * Five is the same order as `BaselineCalculator`'s weekly minimum of four and
 * errs one higher, because a cycle time is a claim about how she WORKS rather
 * than about a single week.
 */
export const MIN_CYCLE_SAMPLES = 5;

/** How far back a cycle is measured. Her recent practice, not her first month. */
export const CYCLE_LOOKBACK_DAYS = 180;

/** The middle value. Even counts take the mean of the two middles. */
export function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Days between two timestamps, or null when either is unusable.
 *
 * A negative span is DROPPED rather than clamped: it means the two rows
 * disagree about order, and a zero substituted for it would read as "same day"
 * — a measurement, about rows that cannot both be right.
 */
function daysBetween(from: string | null | undefined, to: string | null | undefined): number | null {
  if (!from || !to) return null;
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const days = (end - start) / 86_400_000;
  return days >= 0 ? days : null;
}

export async function learnCycleTimes(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date()
): Promise<CyclePart> {
  const since = new Date(now.getTime() - CYCLE_LOOKBACK_DAYS * 86_400_000).toISOString();

  type Contact = { id: string; created_at: string | null };
  type Proposal = {
    contact_id: string | null;
    created_at: string | null;
    sent_at: string | null;
    decided_at: string | null;
  };
  type Booking = { contact_id: string | null; created_at: string | null };
  type Invoice = { created_at: string | null; paid_at: string | null };

  let contacts: Contact[];
  let proposals: Proposal[];
  let bookings: Booking[];
  let invoices: Invoice[];

  try {
    const [c, p, b, i] = await Promise.all([
      supabase.from('crm_contacts').select('id, created_at').eq('user_id', userId),
      supabase
        .from('proposals')
        .select('contact_id, created_at, sent_at, decided_at')
        .eq('user_id', userId)
        .gte('created_at', since),
      supabase
        .from('scheduling_bookings')
        .select('contact_id, created_at')
        .eq('user_id', userId)
        .gte('created_at', since),
      supabase
        .from('payment_invoices')
        .select('created_at, paid_at')
        .eq('user_id', userId)
        .gte('created_at', since),
    ]);

    for (const result of [c, p, b, i]) if (result.error) throw result.error;

    contacts = (c.data ?? []) as Contact[];
    proposals = (p.data ?? []) as Proposal[];
    bookings = (b.data ?? []) as Booking[];
    invoices = (i.data ?? []) as Invoice[];
  } catch (err) {
    logger.warn({ err, userId }, 'Could not read her cycle; claiming nothing about it');
    return {
      /*
       * Fails to REFUSE. A missing cycle time is not a fast one, and a card
       * that said "your quotes turn around the same day" because the read
       * failed would be the worst version of this.
       */
      read: { state: 'unreadable', onUnknown: 'refuse', reason: 'cycle tables unreadable' },
      hops: null,
    };
  }

  const createdAt = new Map<string, string>();
  for (const contact of contacts) {
    if (contact.id && contact.created_at) createdAt.set(contact.id, contact.created_at);
  }

  const spans: Record<CycleHop, number[]> = {
    enquiry_to_quote: [],
    quote_to_decision: [],
    enquiry_to_booking: [],
    invoice_to_payment: [],
  };

  for (const proposal of proposals) {
    const enquiry = proposal.contact_id ? createdAt.get(proposal.contact_id) : null;
    const toQuote = daysBetween(enquiry, proposal.created_at);
    if (toQuote !== null) spans.enquiry_to_quote.push(toQuote);

    const toDecision = daysBetween(proposal.sent_at, proposal.decided_at);
    if (toDecision !== null) spans.quote_to_decision.push(toDecision);
  }

  for (const booking of bookings) {
    const enquiry = booking.contact_id ? createdAt.get(booking.contact_id) : null;
    const toBooking = daysBetween(enquiry, booking.created_at);
    if (toBooking !== null) spans.enquiry_to_booking.push(toBooking);
  }

  for (const invoice of invoices) {
    const toPayment = daysBetween(invoice.created_at, invoice.paid_at);
    if (toPayment !== null) spans.invoice_to_payment.push(toPayment);
  }

  const hops: CycleTime[] = [];
  for (const hop of Object.keys(spans) as CycleHop[]) {
    const values = spans[hop];
    if (values.length < MIN_CYCLE_SAMPLES) continue;
    const median = medianOf(values);
    if (median === null) continue;
    hops.push({ hop, medianDays: Math.round(median * 10) / 10, sampleSize: values.length });
  }

  return { read: { state: 'ok', onUnknown: 'refuse' }, hops };
}
