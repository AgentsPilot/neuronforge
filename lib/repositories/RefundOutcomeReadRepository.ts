// lib/repositories/RefundOutcomeReadRepository.ts
//
// READ-ONLY. What the `refund_not_completed` Needs-you row reads (Money fix B
// #6A, docs/workplans/BUSINESS_OS_MONEY_FIX_B_REFUNDS_WORKPLAN.md, SA C-7).
//
// ── WHY A SEPARATE REPOSITORY ───────────────────────────────────────────────
// `PaymentRefundRepository` is the ledger's WRITER, and its contract is that
// every query is scoped by `user_id` AND `transaction_id`, because the webhook
// reaches it with ids taken from Stripe metadata (a guard test pins that). This
// read is one owner's recent refunds across all their payments, so it cannot
// meet that contract and does not belong on the writer. The same reasoning as
// the finance read repository (SA-F2).
//
// ── SCOPING (CLAUDE.md rule 4) ──────────────────────────────────────────────
// Every query filters `.eq('user_id', userId)`. The payment ids passed to
// `paymentsFor` are ids this file's own first read returned; they are still
// filtered by the owner.
//
// ── SERVICE ROLE (intentional RLS bypass, documented per CLAUDE.md) ─────────
// The Needs-you read runs server-side for the signed-in owner; `payment_refunds`
// is SELECT-only under RLS and the gaps registry reads with the service role.
//
// Errors are returned, never thrown, so the gap's `safely` wrapper decides.
import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer as defaultSupabase } from '@/lib/supabaseServer';

export interface RefundOutcomeReadResult<T> {
  data: T | null;
  error: PostgrestError | null;
}

export const REFUND_OUTCOME_COLUMNS = 'id, transaction_id, amount, currency, status, source, created_at, updated_at';

/** One ledger row, as the Needs-you read sees it. */
export interface RefundOutcomeRow {
  id: string;
  transaction_id: string;
  amount: number | string;
  currency: string;
  status: 'pending' | 'succeeded' | 'failed' | 'canceled';
  source: string;
  created_at: string;
  updated_at: string;
}

export const REFUND_OUTCOME_PAYMENT_COLUMNS = 'id, contact_id, amount, refunded_amount';

/** The payment a refund belongs to: who it is about, and how much is back. */
export interface RefundOutcomePaymentRow {
  id: string;
  contact_id: string | null;
  amount: number | string | null;
  refunded_amount: number | string | null;
}

export class RefundOutcomeReadRepository {
  private supabase: SupabaseClient;

  constructor(supabaseClient?: SupabaseClient) {
    this.supabase = supabaseClient || defaultSupabase;
  }

  /**
   * This owner's refunds created since `sinceIso`, newest first, every status:
   * the `succeeded` ones are what closes an earlier failure on the same payment.
   */
  async listRecent(userId: string, sinceIso: string, limit = 200): Promise<RefundOutcomeReadResult<RefundOutcomeRow[]>> {
    const { data, error } = await this.supabase
      .from('payment_refunds')
      .select(REFUND_OUTCOME_COLUMNS)
      .eq('user_id', userId)
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(limit);

    return { data: error ? null : ((data ?? []) as unknown as RefundOutcomeRow[]), error };
  }

  /** The payments behind those refunds, this owner's only. */
  async paymentsFor(userId: string, transactionIds: string[]): Promise<RefundOutcomeReadResult<RefundOutcomePaymentRow[]>> {
    if (transactionIds.length === 0) return { data: [], error: null };

    const { data, error } = await this.supabase
      .from('payment_transactions')
      .select(REFUND_OUTCOME_PAYMENT_COLUMNS)
      .eq('user_id', userId)
      .in('id', transactionIds);

    return { data: error ? null : ((data ?? []) as unknown as RefundOutcomePaymentRow[]), error };
  }
}

export const refundOutcomeReadRepository = new RefundOutcomeReadRepository();
