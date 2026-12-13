/**
 * Which refunds the owner has not been told the end of (Money fix B #6A).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The refund dialog shows what Stripe answered at the time. What it cannot show
 * is an answer that comes later: a reply that never arrived (the row stays
 * `pending`), a `refund.failed` after a success, or a check that finds the
 * earlier refund never reached Stripe. Before this, those reached the owner
 * only inside a drawer they had to open (audit R-3).
 *
 * SA C-7: only outcomes the owner did NOT see.
 *   - `pending` for more than an hour: Stripe has not confirmed it;
 *   - `failed` / `canceled` that did not come from the dialog itself: from the
 *     webhook (`source <> 'app'`), or written more than two minutes after the
 *     request (a late answer). A refusal shown on the spot is settled within
 *     seconds of the request, so it is not repeated here.
 *
 * Closes on its own once nothing is left to do: a LATER refund on the same
 * payment succeeded, or the payment is fully refunded. Each row keeps its own
 * amount and currency; nothing is summed.
 *
 * Pure: the definition in `definitions.ts` reads, this decides.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/gaps/refundNotCompleted
 */

import type { RefundOutcomePaymentRow, RefundOutcomeRow } from '@/lib/repositories/RefundOutcomeReadRepository';

/** How far back to look. Older failures are history, not an errand. */
export const REFUND_ATTENTION_WINDOW_DAYS = 30;
/** A pending refund is news after this long. */
export const REFUND_UNCONFIRMED_AFTER_MS = 60 * 60 * 1000;
/** A failure written later than this after the request was not seen in the dialog. */
export const REFUND_LATE_ANSWER_MS = 2 * 60 * 1000;

export type RefundAttentionState = 'failed' | 'unconfirmed';

export interface RefundAttention {
  row: RefundOutcomeRow;
  state: RefundAttentionState;
}

export function refundsNeedingOwner(
  rows: RefundOutcomeRow[],
  payments: RefundOutcomePaymentRow[],
  nowMs: number
): RefundAttention[] {
  const paymentById = new Map(payments.map(p => [p.id, p]));
  const at = (iso: string) => new Date(iso).getTime();

  return rows.flatMap((row): RefundAttention[] => {
    let state: RefundAttentionState;
    if (row.status === 'pending') {
      if (nowMs - at(row.created_at) <= REFUND_UNCONFIRMED_AFTER_MS) return [];
      state = 'unconfirmed';
    } else if (row.status === 'failed' || row.status === 'canceled') {
      const late = at(row.updated_at) - at(row.created_at) > REFUND_LATE_ANSWER_MS;
      if (row.source === 'app' && !late) return [];
      state = 'failed';
    } else {
      return [];
    }

    // Superseded: a later refund on the same payment went through.
    const settledLater = rows.some(
      other =>
        other.transaction_id === row.transaction_id &&
        other.status === 'succeeded' &&
        at(other.created_at) > at(row.created_at)
    );
    if (settledLater) return [];

    // Nothing left to return on that payment.
    const paid = paymentById.get(row.transaction_id);
    if (paid && Number(paid.amount ?? 0) > 0 && Number(paid.refunded_amount ?? 0) >= Number(paid.amount)) return [];

    return [{ row, state }];
  });
}
