/**
 * Who already has a next step: the one definition (SA RR-6, Advisor Freshness
 * F-2a).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY ONE HELPER
 *
 * Three detectors ask whether anything is going to happen with a person:
 * `conv_no_next_step` (is anything planned?), `crm_cold_leads` and
 * `conv_pipeline_stuck` (OD-6: an owner who booked the person or wrote a task
 * for them has handled it, and must not be told again). If each wrote its own
 * reads, "a next step" would mean three slightly different things and the
 * three cards would disagree about the same person.
 *
 * A NEXT STEP IS:
 *   - a booking that is not `cancelled` and starts now or later, or
 *   - a task in the `$semantic` `open` set (`pending`, `in_progress`).
 *
 * Presence reads only, under the detector row ceiling. A truncated read can
 * only miss a next step, so it can only over-count: it fails toward telling
 * the owner, never toward hiding a person.
 *
 * A read that fails THROWS, naming its source. An empty exclusion here does not
 * under-report, it over-reports (everyone with a booking would be listed), so
 * the detector refuses the finding rather than quietly using nothing.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/detectors/nextStep
 */

import { detectorRows } from './detectorQuery';
import type { Predicate } from '@/lib/business-os/bizql/types';

/**
 * The contact ids, among `contactIds` when given, that have a next step.
 *
 * `contactIds` narrows both reads to the people the detector is about to
 * report; omit it to read the owner's whole future (as `conv_no_next_step`,
 * which judges every contact, always has).
 */
export async function contactsWithANextStep(
  userId: string,
  now: Date,
  contactIds?: readonly string[]
): Promise<Set<string>> {
  if (contactIds && contactIds.length === 0) return new Set();

  const forThese: Predicate[] = contactIds ? [{ field: 'contact_id', op: 'in', value: [...contactIds] }] : [];

  const named = <T>(source: string, read: Promise<T[]>): Promise<T[]> =>
    read.catch((err: unknown) => {
      throw new Error(`next_step: ${source} unreadable: ${err instanceof Error ? err.message : String(err)}`);
    });

  const [bookings, tasks] = await Promise.all([
    // A future they already have.
    named(
      'scheduling_bookings',
      detectorRows<{ contact_id: string | null }>(userId, {
        entity: 'bookings',
        where: [
          ...forThese,
          { field: 'status', op: 'neq', value: 'cancelled' },
          { field: 'start_time', op: 'gte', value: now.toISOString() },
        ],
        select: ['contact_id'],
      })
    ),
    // A future the owner has written down.
    named(
      'crm_tasks',
      detectorRows<{ contact_id: string | null }>(userId, {
        entity: 'tasks',
        /*
         * `{ $semantic: 'open' }`: `crm_tasks.status.semanticTerms.open` is
         * declared `['pending', 'in_progress']`, which against that enum is
         * exactly "not completed and not cancelled".
         */
        where: [...forThese, { field: 'status', op: 'in', value: [{ $semantic: 'open' }] }],
        select: ['contact_id'],
      })
    ),
  ]);

  const out = new Set<string>();
  for (const row of [...bookings, ...tasks]) {
    if (row.contact_id) out.add(String(row.contact_id));
  }
  return out;
}
