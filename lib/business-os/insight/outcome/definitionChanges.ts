/**
 * A reading taken under one definition is never compared with one taken under
 * another.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 *
 * The outcome loop's whole job is to answer "did it get better?" by reading one
 * metric twice, months apart. That only means anything while the metric means
 * the same thing at both ends.
 *
 * `cashflow.ar_overdue_usd` has 244 daily rows going back to August, written
 * under a selection (`status = 'overdue'`, any due date) that disagreed with
 * the figure the owner was shown. Correcting it to one shared definition
 * (`payments/overdueReceivables.ts`) is right, and it leaves a seam: a "before"
 * read from an August row against an "after" read from a January row would
 * report a movement that is partly the definition changing underneath it.
 *
 * On a live account the old selection counted 4 invoices and 514.04 where the
 * new one counts 2 and 222.04. That is a 57% "improvement" the owner did not
 * earn, and it would be stored as a verdict and learned from.
 *
 * So a straddling pair is refused. The sweep falls through to its gap fallback,
 * and failing that reports `unmeasurable` — which is the honest answer and
 * already a stored verdict.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS LIST SHRINKS BY TIME, NOT BY EDITING
 *
 * Each entry stops mattering on its own: once both readings for every live
 * horizon fall after the change date, the function returns true for everything
 * and the entry is inert. Nothing needs removing, and removing one early would
 * silently restore the false verdict it exists to prevent.
 *
 * @module lib/business-os/insight/outcome/definitionChanges
 */

import { OVERDUE_DEFINITION_CHANGED_AT } from '@/lib/payments/overdueReceivables';

/**
 * When each metric key's definition last changed.
 *
 * A key absent from here has never changed, which is the case for all but one.
 */
export const DEFINITION_CHANGED_AT: Readonly<Record<string, string>> = {
  'cashflow.ar_overdue_usd': OVERDUE_DEFINITION_CHANGED_AT,
};

/**
 * Whether two readings of this metric describe the same thing.
 *
 * True for every key that has never changed, and for a pair that falls wholly
 * on one side of the change. False only for a pair that straddles it.
 */
export function comparableAcross(metricKey: string, from: Date, to: Date): boolean {
  const changedAt = DEFINITION_CHANGED_AT[metricKey];
  if (!changedAt) return true;

  const changed = Date.parse(changedAt);
  if (!Number.isFinite(changed)) return true;

  const earlier = Math.min(from.getTime(), to.getTime());
  const later = Math.max(from.getTime(), to.getTime());

  /* Both before, or both after. Straddling is the one refused case. */
  return later < changed || earlier >= changed;
}
