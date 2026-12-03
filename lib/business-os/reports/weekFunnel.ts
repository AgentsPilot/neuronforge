/**
 * The week's funnel, counted as PEOPLE who came by themselves.
 *
 * The weekly verdict reads "found you, got in touch, booked" as one funnel, so
 * every beat has to count the same kind of thing. It did not: "got in touch"
 * was every contact created, including the ones the owner typed in and the ones
 * an agent imported, and "booked" was appointments rather than people. On one
 * live account the card read 2 found you, 4 got in touch, 9 booked: nobody had
 * got in touch by themselves, and the nine bookings were all one client.
 *
 * @see components/business-os/insight/LiveDashboard.tsx (the verdict)
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { contactChannel } from '@/lib/business-os/channel-insights/ChannelPerformanceService';
import type { Channel } from '@/lib/business-os/channel-insights/channelFromReferrer';

const logger = createLogger({ module: 'WeekFunnel' });

/**
 * Channels that mean nobody reached out: the owner added them, or one of the
 * owner's agents filed them from a list. An email enquiry the inbox agent
 * filed is NOT here: that person wrote in.
 */
const NOT_SELF_ARRIVED: ReadonlySet<Channel> = new Set<Channel>(['manual', 'spreadsheet']);

/**
 * Contacts created since `since` who came in by themselves.
 *
 * Classified by `contactChannel`, the same rule the "Where your clients come
 * from" card uses, so the two never disagree about who the owner added.
 * `ownHosts` is empty on purpose: only `manual` and `spreadsheet` are excluded,
 * and neither depends on which host a referrer belongs to.
 */
export async function selfArrivedContactsSince(
  client: SupabaseClient,
  userId: string,
  since: string
): Promise<number> {
  const { data, error } = await client
    .from('crm_contacts')
    .select('referrer_domain, utm_source, source_metadata, source, tags')
    .eq('user_id', userId)
    .gte('created_at', since);

  if (error) {
    logger.error({ err: error, userId }, 'Could not read the week\'s contacts');
    return 0;
  }

  return (data ?? []).filter(contact => !NOT_SELF_ARRIVED.has(contactChannel(contact, []).channel)).length;
}

/**
 * Distinct clients with a booking placed since `since`, cancellations excluded.
 *
 * Placed, dated by `created_at`, like `bookings_placed_this_week`: the same
 * set of bookings, counted by who made them rather than how many.
 */
export async function clientsWhoBookedSince(
  client: SupabaseClient,
  userId: string,
  since: string
): Promise<number> {
  const { data, error } = await client
    .from('scheduling_bookings')
    .select('contact_id')
    .eq('user_id', userId)
    .neq('status', 'cancelled')
    .gte('created_at', since);

  if (error) {
    logger.error({ err: error, userId }, 'Could not read the week\'s bookings');
    return 0;
  }

  const rows = (data ?? []) as { contact_id: string | null }[];
  /* A booking with no contact is still one person: counted, never merged. */
  const anonymous = rows.filter(row => !row.contact_id).length;
  return new Set(rows.map(row => row.contact_id).filter(Boolean)).size + anonymous;
}
