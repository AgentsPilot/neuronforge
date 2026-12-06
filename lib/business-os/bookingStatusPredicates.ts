/**
 * Booking-status rules in the shape a catalog query needs.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS NOT IN `bookingStatus.ts`
 *
 * Because that file imports NOTHING, and a test pins it. Its header gives the
 * reason and it is an outage rather than a preference: a public page that
 * pulled in a module reaching for a service-role key which was not there took
 * down every public page in this app. `bookingStatus.ts` is reached from the
 * public booking-management routes, so even a type-only import is a line
 * somebody later drops the `type` from.
 *
 * So the VALUES live there, next to the statuses they describe, and the BizQL
 * shapes live here, built from them. One list, two spellings, no drift -- and
 * nothing a public route imports gains a dependency.
 *
 * @module lib/business-os/bookingStatusPredicates
 */

import { MEETING_STATUSES_HOLDING_SLOT } from '@/lib/business-os/bookingStatus';
import type { Predicate } from '@/lib/business-os/bizql/types';

/**
 * The hour was spent, so it is not available -- for a BizQL `where`.
 *
 * The same rule as `MEETING_HOLDS_SLOT_FILTER`, which is the PostgREST string
 * for a hand-written chain, and built from the same list so the two cannot
 * disagree. See that constant's note for WHY a no-show holds its slot: the
 * client booked it, the owner waited, nobody else could have had it, and the
 * missed session is charged.
 *
 * `is_null` is a separate branch and has to be. Null means "nobody has said
 * yet", which is the COMMON case on a working diary -- 70 of 176 live rows --
 * and a semantic term expands to a list of values, which cannot contain null.
 * That is also why the catalog declares no term for this rule.
 */
export const MEETING_HOLDS_SLOT_PREDICATE: Predicate = {
  or: [
    { field: 'meeting_status', op: 'is_null' },
    { field: 'meeting_status', op: 'in', value: [...MEETING_STATUSES_HOLDING_SLOT] },
  ],
};
