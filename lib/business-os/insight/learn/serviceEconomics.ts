/**
 * What she sells, and what an hour of each of it earns.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE PLATFORM HOLDS THIS AND NEVER SAYS IT
 *
 * Her services, their prices, their durations and every booking against them
 * have been in the database since she set them up. Nothing has ever told her
 * which of them her clients actually turn up for.
 *
 * On the reporting account that is the difference between a 44% completion rate
 * on one service and 7% on another with fourteen bookings behind it — her own
 * figures, no benchmark needed to make them worth reading.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO FIGURE IS COMPLETED FROM A DEFAULT
 *
 * Her most-booked service, with 24 bookings, HAS NO PRICE. Three others have no
 * duration. An `earningsPerHour` computed with a fallback for either would be
 * fiction attached to her best-selling work, so it is present only where both
 * are genuinely set, and `incomplete` counts the rest rather than hiding them —
 * "we cannot tell you what this one earns, and here is why" is a true thing to
 * say and a useful one.
 *
 * Likewise `completionRate` is null, never 0, for a service with no bookings:
 * zero of zero is not a rate (INV-1).
 *
 * ⚠️ `scheduling_services.currency` IS THE AUTHORITY for what a client is
 * charged (CLAUDE.md § Currency & Timezone), so it travels with the price and
 * is never replaced by the business default. Nothing here sums across services.
 *
 * @module lib/business-os/insight/learn/serviceEconomics
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { normaliseCurrencyCode } from '@/lib/business-os/finance/currencyGroups';
import type { ServiceEconomics, ServicesPart } from './types';

const logger = createLogger({ module: 'InsightLearnServices' });

/** A booking that happened, as against one that was cancelled or is still ahead. */
const COMPLETED_STATUSES = new Set(['completed']);

export async function learnServiceEconomics(
  supabase: SupabaseClient,
  userId: string
): Promise<ServicesPart> {
  type ServiceRow = {
    id: string;
    service_name: string | null;
    price: number | string | null;
    currency: string | null;
    duration_minutes: number | null;
  };
  type BookingRow = { service_id: string | null; status: string | null };

  let services: ServiceRow[];
  let bookings: BookingRow[];

  try {
    const [serviceResult, bookingResult] = await Promise.all([
      supabase
        .from('scheduling_services')
        .select('id, service_name, price, currency, duration_minutes')
        .eq('user_id', userId),
      supabase.from('scheduling_bookings').select('service_id, status').eq('user_id', userId),
    ]);

    if (serviceResult.error) throw serviceResult.error;
    if (bookingResult.error) throw bookingResult.error;

    services = (serviceResult.data ?? []) as ServiceRow[];
    bookings = (bookingResult.data ?? []) as BookingRow[];
  } catch (err) {
    logger.warn({ err, userId }, 'Could not read what she sells; claiming nothing about it');
    return {
      /*
       * Fails to REFUSE. An unreadable catalogue is not an empty one, and
       * "you sell nothing" is the worst sentence this part could produce.
       */
      read: { state: 'unreadable', onUnknown: 'refuse', reason: 'services or bookings unreadable' },
      services: null,
      incomplete: null,
    };
  }

  const counts = new Map<string, { bookings: number; completed: number }>();
  for (const booking of bookings) {
    if (!booking.service_id) continue;
    const held = counts.get(booking.service_id) ?? { bookings: 0, completed: 0 };
    held.bookings += 1;
    if (booking.status && COMPLETED_STATUSES.has(booking.status)) held.completed += 1;
    counts.set(booking.service_id, held);
  }

  let incomplete = 0;

  const economics: ServiceEconomics[] = services.map(service => {
    const held = counts.get(service.id) ?? { bookings: 0, completed: 0 };

    /* `numeric` arrives as a string, and `Number(null)` is 0. Both checked. */
    const rawPrice = service.price === null ? null : Number(service.price);
    const price = rawPrice !== null && Number.isFinite(rawPrice) ? rawPrice : null;

    const duration =
      typeof service.duration_minutes === 'number' && service.duration_minutes > 0
        ? service.duration_minutes
        : null;

    /*
     * A price of zero is a real price — she has a free intro meeting — so the
     * test is on presence, never on truthiness. Only a MISSING half makes the
     * service incomplete.
     */
    if ((price === null) !== (duration === null)) incomplete += 1;

    return {
      serviceId: service.id,
      name: (service.service_name ?? '').trim() || service.id,
      price,
      currency: normaliseCurrencyCode(service.currency),
      durationMinutes: duration,
      bookings: held.bookings,
      completed: held.completed,
      completionRate: held.bookings > 0 ? held.completed / held.bookings : null,
      earningsPerHour:
        price !== null && duration !== null
          ? Math.round(((price * 60) / duration) * 100) / 100
          : null,
    };
  });

  /* Most-booked first: what she does most is what a sentence about her is about. */
  economics.sort((a, b) => b.bookings - a.bookings || a.name.localeCompare(b.name));

  return { read: { state: 'ok', onUnknown: 'refuse' }, services: economics, incomplete };
}
