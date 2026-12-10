// lib/repositories/PaymentReminderRepository.ts
// Repository for the `payment_reminders` table.
//
// Phase-2 of the Payments repo-layer conformance work. Mirrors PaymentRepository.ts
// (constructor DI with a supabaseServer default, module-level Pino logger,
// { data, error } results, singleton export, direct-path import — no barrel).
//
// IMPORTANT: `payment_reminders` has NO `updated_at` column. None of the update
// methods here may write `updated_at` (B2 — the previous service/route writes to
// this phantom column caused the updates to fail under PostgREST).

import { SupabaseClient } from '@supabase/supabase-js';
import { supabaseServer } from '@/lib/supabaseServer';
import { createLogger } from '@/lib/logger';
import type { PaymentRepositoryResult } from '@/lib/repositories/PaymentRepository';
import type {
  PaymentReminder,
  ReminderStatus as ServiceReminderStatus,
} from '@/lib/services/PaymentReminderService';

const logger = createLogger({ service: 'PaymentReminderRepository' });

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THESE READS PAGE INSTEAD OF ASKING FOR 2,000 ROWS
 *
 * Two reads below once said `.limit(2000)`. PostgREST returns at most 1,000
 * rows per call whatever the limit asks for, so the second thousand was never
 * coming: the read silently returned 1,000 and both callers treated that as
 * the whole window.
 *
 * Both are AGGREGATIONS, and truncation moves them in the dangerous direction.
 * `countAutomaticEmailsSince` is how the platform knows how many chases it has
 * already sent on its own; an undercount is permission to send more. A count
 * that silently floors at a thousand is the shape of a double-send, which is
 * the one failure the reminder system exists to avoid.
 *
 * So: pages of 1,000 ordered by `id`, the table's unique key, so pages neither
 * overlap nor skip. Reaching the ceiling is an ERROR, never a partial answer,
 * exactly as `BusinessOsFinanceSnapshotReadRepository` decided for the same
 * reason. FF1-R1 (no single read above 1,000 rows) is enforced in CI by
 * `rangeCap.source.guard.test.ts`.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** PostgREST's own per-call maximum. Asking for more returns this many. */
const REMINDER_PAGE_SIZE = 1000;

/**
 * The point at which a reminder read stops and reports failure.
 *
 * Generous: it is the count of reminder rows one owner produced inside one
 * window. Passing it means something is wrong with the data, and a wrong
 * answer about what has already been sent is worse than no answer.
 */
const REMINDER_READ_CEILING = 20000;

// ==================== TYPES ====================

export type ReminderStatus = ServiceReminderStatus;

/**
 * Raw `payment_reminders` row (no `updated_at` — the column does not exist).
 * Aliased to the service's `PaymentReminder` so rerouted service methods stay
 * type-compatible without casts.
 */
export type PaymentReminderRow = PaymentReminder;

export interface PaymentReminderInsert {
  user_id: string;
  invoice_id?: string | null;
  installment_id?: string | null;
  contact_id: string;
  reminder_type: string;
  scheduled_at: string;
  channel: string;
  template_id?: string | null;
  status?: ReminderStatus;
  /** Set when the row records a send that already happened (an invoice chase). */
  sent_at?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ListRemindersOptions {
  invoiceId?: string;
  installmentId?: string;
  contactId?: string;
  status?: ReminderStatus;
  limit?: number;
  offset?: number;
}

export class PaymentReminderRepository {
  private supabase: SupabaseClient;

  constructor(supabase: SupabaseClient = supabaseServer) {
    this.supabase = supabase;
  }

  async create(row: PaymentReminderInsert): Promise<PaymentRepositoryResult<PaymentReminderRow>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_reminders')
        .insert({
          user_id: row.user_id,
          invoice_id: row.invoice_id ?? null,
          installment_id: row.installment_id ?? null,
          contact_id: row.contact_id,
          reminder_type: row.reminder_type,
          scheduled_at: row.scheduled_at,
          channel: row.channel,
          template_id: row.template_id ?? null,
          status: row.status ?? 'pending',
          /* Was dropped here, so every invoice chase recorded as `sent` had a
             null `sent_at` although its caller passed one. */
          sent_at: row.sent_at ?? null,
          metadata: row.metadata ?? {},
        })
        .select()
        .single();

      if (error) throw error;
      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, userId: row.user_id }, 'Failed to create payment reminder');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Update a reminder's status/dispatch fields.
   *
   * B1 (security): scoped by BOTH `id` AND `user_id` — the previous service update
   * was id-only, a cross-tenant write gap.
   * B2: never writes `updated_at` (no such column).
   */
  async updateStatus(
    id: string,
    userId: string,
    patch: { status?: ReminderStatus; sent_at?: string | null; error_message?: string | null }
  ): Promise<PaymentRepositoryResult<null>> {
    try {
      const { error } = await this.supabase
        .from('payment_reminders')
        .update(patch)
        .eq('id', id)
        .eq('user_id', userId);

      if (error) throw error;
      return { data: null, error: null };
    } catch (error) {
      logger.error({ err: error, id, userId }, 'Failed to update reminder status');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Close a claimed reminder the pre-send gate stopped, and say why.
   *
   * `skipped` is a documented terminal value of `payment_reminders.status`
   * from Learning Loop Phase A slice 5a. The column carries no CHECK (the
   * 20261145 pre-check proves it), so it needs no DDL. It is not `cancelled`
   * (the owner or a settlement called it off) and not `failed` (something
   * broke): another sender owns the job, or the same message already went out
   * inside the job's interval. The decision row says which.
   *
   * B1: scoped by id AND user_id. B2: no `updated_at`.
   */
  async markSkipped(
    id: string,
    userId: string,
    reason: string,
    decisionId: string | null
  ): Promise<PaymentRepositoryResult<null>> {
    try {
      const { error } = await this.supabase
        .from('payment_reminders')
        .update({
          status: 'skipped',
          error_message: decisionId ? `${reason} (decision ${decisionId})` : reason,
          claimed_by: null,
          claimed_at: null,
        })
        .eq('id', id)
        .eq('user_id', userId);

      if (error) throw error;
      return { data: null, error: null };
    } catch (error) {
      logger.error({ err: error, id, userId }, 'Failed to mark reminder skipped');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Put a claimed reminder back to wait, WITHOUT spending a send attempt.
   *
   * The pre-send gate could not tell who handles the job (J-R5 send half).
   * Nothing is known to be wrong, so the row goes back to `pending` with a
   * later `next_attempt_at`, and the attempt the claim spent is given back:
   * the reaper dead-letters at MAX_ATTEMPTS, and a passing read error must
   * never make a reminder terminal (SA SR-11). Conditional on `processing`.
   *
   * B1: scoped by id AND user_id. B2: no `updated_at`.
   */
  async defer(
    id: string,
    userId: string,
    attemptsSpent: number,
    nextAttemptAt: string
  ): Promise<PaymentRepositoryResult<null>> {
    try {
      const { error } = await this.supabase
        .from('payment_reminders')
        .update({
          status: 'pending',
          claimed_by: null,
          claimed_at: null,
          attempts: Math.max(0, attemptsSpent - 1),
          next_attempt_at: nextAttemptAt,
        })
        .eq('id', id)
        .eq('user_id', userId)
        .eq('status', 'processing');

      if (error) throw error;
      return { data: null, error: null };
    } catch (error) {
      logger.error({ err: error, id, userId }, 'Failed to defer reminder; the reaper will return it');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The owner chased this invoice themselves: close every pending automatic
   * reminder for it as `skipped` / `sent_by_owner` (J-R8, SA SR-6).
   *
   * Called ONLY after the owner's own send succeeded. `pending` only: a row
   * already `processing` meets the owner's decision row at its own gate call.
   *
   * B1: scoped by user_id. B2: no `updated_at`.
   */
  async supersedePending(params: {
    userId: string;
    invoiceId: string;
    decisionId: string | null;
  }): Promise<{ count: number; error: Error | null }> {
    try {
      const { data, error } = await this.supabase
        .from('payment_reminders')
        .update({
          status: 'skipped',
          error_message: params.decisionId ? `sent_by_owner (decision ${params.decisionId})` : 'sent_by_owner',
        })
        .eq('user_id', params.userId)
        .eq('invoice_id', params.invoiceId)
        .eq('status', 'pending')
        .select('id');

      if (error) throw error;
      return { count: (data ?? []).length, error: null };
    } catch (error) {
      logger.error({ err: error, ...params }, 'Failed to close pending reminders after an owner chase');
      return { count: 0, error: error as Error };
    }
  }

  /**
   * Move a reminder to the day it belongs on, because the due date it was
   * written for has changed (the "never early" check, `reminderTiming`).
   *
   * Two callers, two starting states:
   *   - the drain, on a row it has CLAIMED (`claimedAttempts` given): back to
   *     `pending`, claim released, the attempt the claim spent given back, as
   *     `defer` does. Moving is not a failure and must never walk a row toward
   *     the reaper's dead letter.
   *   - the invoice edit, on a row still `pending` (no `claimedAttempts`).
   *
   * `scheduled_at` moves (not only `next_attempt_at`), so every reader of the
   * queue, the Needs-you card's "next reminder" included, sees the real day.
   * Conditional on the starting status, so a row another worker has taken in
   * the meantime is left to it.
   *
   * Returns how many rows moved (0 or 1), so a caller never counts a row that
   * another worker took in the meantime as moved (SA S5/S6).
   *
   * B1: scoped by id AND user_id. B2: no `updated_at`.
   */
  async reschedule(
    id: string,
    userId: string,
    scheduledAt: string,
    options: { claimedAttempts?: number } = {}
  ): Promise<PaymentRepositoryResult<number>> {
    try {
      const fromClaim = options.claimedAttempts !== undefined;
      const { data, error } = await this.supabase
        .from('payment_reminders')
        .update({
          status: 'pending',
          scheduled_at: scheduledAt,
          next_attempt_at: null,
          claimed_by: null,
          claimed_at: null,
          ...(fromClaim ? { attempts: Math.max(0, (options.claimedAttempts ?? 1) - 1) } : {}),
        })
        .eq('id', id)
        .eq('user_id', userId)
        .eq('status', fromClaim ? 'processing' : 'pending')
        .select('id');

      if (error) throw error;
      return { data: data?.length || 0, error: null };
    } catch (error) {
      logger.error({ err: error, id, userId }, 'Failed to reschedule reminder');
      return { data: null, error: error as Error };
    }
  }

  /** Cancel a single pending reminder. Returns the number of rows cancelled. B2: no `updated_at`. */
  async cancel(id: string, userId: string): Promise<PaymentRepositoryResult<number>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_reminders')
        .update({ status: 'cancelled' })
        .eq('id', id)
        .eq('user_id', userId)
        .eq('status', 'pending')
        .select();

      if (error) throw error;
      return { data: data?.length || 0, error: null };
    } catch (error) {
      logger.error({ err: error, id, userId }, 'Failed to cancel reminder');
      return { data: null, error: error as Error };
    }
  }

  /** Cancel all pending reminders for an invoice. Returns count. B2: no `updated_at`. */
  async cancelByInvoice(invoiceId: string, userId: string): Promise<PaymentRepositoryResult<number>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_reminders')
        .update({ status: 'cancelled' })
        .eq('invoice_id', invoiceId)
        .eq('user_id', userId)
        .eq('status', 'pending')
        .select();

      if (error) throw error;
      return { data: data?.length || 0, error: null };
    } catch (error) {
      logger.error({ err: error, invoiceId, userId }, 'Failed to cancel invoice reminders');
      return { data: null, error: error as Error };
    }
  }

  /** Cancel all pending reminders for an installment. Returns count. B2: no `updated_at`. */
  async cancelByInstallment(
    installmentId: string,
    userId: string
  ): Promise<PaymentRepositoryResult<number>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_reminders')
        .update({ status: 'cancelled' })
        .eq('installment_id', installmentId)
        .eq('user_id', userId)
        .eq('status', 'pending')
        .select();

      if (error) throw error;
      return { data: data?.length || 0, error: null };
    } catch (error) {
      logger.error({ err: error, installmentId, userId }, 'Failed to cancel installment reminders');
      return { data: null, error: error as Error };
    }
  }

  /** User-scoped reminder query (newest scheduled first). */
  async list(
    userId: string,
    options: ListRemindersOptions = {}
  ): Promise<PaymentRepositoryResult<PaymentReminderRow[]>> {
    try {
      const { invoiceId, installmentId, contactId, status, limit = 50, offset = 0 } = options;

      let query = this.supabase
        .from('payment_reminders')
        .select('*')
        .eq('user_id', userId);

      if (invoiceId) query = query.eq('invoice_id', invoiceId);
      if (installmentId) query = query.eq('installment_id', installmentId);
      if (contactId) query = query.eq('contact_id', contactId);
      if (status) query = query.eq('status', status);

      query = query
        .order('scheduled_at', { ascending: false })
        .range(offset, offset + limit - 1);

      const { data, error } = await query;
      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, userId, options }, 'Failed to list reminders');
      return { data: null, error: error as Error };
    }
  }

  // ==================== CRON / BATCH (cross-user) ====================

  /**
   * Atomically claim a batch of due pending reminders (flips pending→processing).
   *
   * Replaces the old findDue→dispatch→deleteById dance: the claim RPC selects due
   * `pending` rows FOR UPDATE SKIP LOCKED and flips them to `processing` in one
   * round-trip, so two overlapping cron runs never dispatch the same reminder.
   *
   * ⟨unscoped-by-design⟩ — the reminders cron drains every user's due rows via the
   * SECURITY DEFINER RPC. Precedent: PluginConnectionRepository.markExpired.
   */
  async claimDue(runnerId: string, batch: number): Promise<PaymentRepositoryResult<PaymentReminderRow[]>> {
    try {
      const { data, error } = await this.supabase.rpc('claim_due_payment_reminders', {
        p_runner: runnerId,
        p_batch: batch,
      });

      if (error) throw error;
      return { data: (data as PaymentReminderRow[]) || [], error: null };
    } catch (error) {
      logger.error({ err: error, runnerId }, 'Failed to claim due reminders');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Reap reminders stuck in `processing` past the lease (back to pending, or
   * `failed` dead-letter at max attempts).
   *
   * ⟨unscoped-by-design⟩ — cross-user safety-net sweep via SECURITY DEFINER RPC.
   * Precedent: PluginConnectionRepository.markExpired.
   */
  async reapStale(
    leaseSeconds: number,
    maxAttempts: number
  ): Promise<PaymentRepositoryResult<PaymentReminderRow[]>> {
    try {
      const { data, error } = await this.supabase.rpc('reap_stale_payment_reminders', {
        p_lease_seconds: leaseSeconds,
        p_max_attempts: maxAttempts,
      });

      if (error) throw error;
      return { data: (data as PaymentReminderRow[]) || [], error: null };
    } catch (error) {
      logger.error({ err: error, leaseSeconds, maxAttempts }, 'Failed to reap stale reminders');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Recent reminders of a type for an invoice since a threshold (dedup check).
   *
   * ⟨unscoped-by-design⟩ — the overdue-items cron iterates every user's overdue
   * invoices; the invoice id already localises ownership.
   */
  /**
   * @param reminderType a single type, or `null` for ANY reminder on the invoice.
   *
   * Null is what the spacing floor asks with. Scoping the question to one type
   * was the reason a client could be written to three mornings running: an
   * `upcoming_due` yesterday did not block a `due_today` today, and that did
   * not block an `overdue` tomorrow. Each check passed because each looked only
   * at its own kind, while the person reading the inbox saw one invoice, three
   * days, three emails.
   */
  /**
   * The overdue reminders this business wrote to one client since `since`,
   * newest first, with their metadata: the collection agent's weekly cadence
   * reads its OWN statements out of them (`metadata.via`, `askedByAPerson`,
   * `sender`) in `sendInvoiceChase`.
   *
   * Scoped by `user_id` (CLAUDE.md rule 4), unlike `findRecentByContact`. Keyed
   * on the contact, or on the invoice where there is no CRM contact.
   * Returns `id, metadata`, at most 50 rows.
   */
  async findRecentOverdueForClient(params: {
    userId: string;
    /** The client; when absent, the invoice stands in for it (an ad-hoc invoice with no CRM row). */
    contactId?: string | null;
    invoiceId?: string | null;
    /** ISO instant: rows created at or after it. */
    since: string;
    statuses: readonly string[];
  }): Promise<PaymentRepositoryResult<Array<{ id: string; metadata: Record<string, unknown> | null }>>> {
    try {
      if (!params.contactId && !params.invoiceId) {
        throw new Error('findRecentOverdueForClient needs a contactId or an invoiceId');
      }
      let query = this.supabase
        .from('payment_reminders')
        .select('id, metadata')
        .eq('user_id', params.userId)
        .eq('reminder_type', 'overdue')
        .gte('created_at', params.since)
        .in('status', [...params.statuses]);
      query = params.contactId
        ? query.eq('contact_id', params.contactId)
        : query.eq('invoice_id', params.invoiceId as string);

      /* Newest first BEFORE the limit, so a client with many consolidated
         invoices cannot have the agent's own latest row cut off (SA A-R1 nit). */
      const { data, error } = await query.order('created_at', { ascending: false }).limit(50);

      if (error) throw error;
      return {
        data: ((data ?? []) as Array<{ id: string; metadata: Record<string, unknown> | null }>),
        error: null,
      };
    } catch (error) {
      logger.error(
        { err: error, userId: params.userId, contactId: params.contactId ?? null, invoiceId: params.invoiceId ?? null },
        'Failed to read recent overdue reminders for a client'
      );
      return { data: null, error: error as Error };
    }
  }

  /**
   * Has this CLIENT been chased recently, about anything?
   *
   * ─────────────────────────────────────────────────────────────────────────────
   * WHY THE CONTACT AND NOT THE INVOICE
   *
   * `findRecentByInvoice` below answers "has this debt been chased", and that is
   * the wrong unit for a person's inbox. The overdue agent scattered one send
   * per invoice keyed on `invoice_id`, so a client holding three late invoices
   * received THREE emails in the same run, each one correctly deduped against
   * its own invoice and none of them able to see the other two.
   *
   * The client does not experience three debts. They experience three emails in
   * one minute from a business they already owe money to.
   *
   * One statement per client per cooldown, and this is the question that decides
   * it. Same table as the per-invoice read, so the deterministic chaser's own
   * sends count here too: its day-7 send postpones the agent's first statement
   * rather than landing beside it.
   *
   * `reminderType` is accepted for symmetry but will almost always be
   * `'overdue'`: a client being chased for a debt and a client being told an
   * invoice falls due next week are not the same conversation, and the second
   * must not suppress the first.
   * ─────────────────────────────────────────────────────────────────────────────
   */
  async findRecentByContact(
    contactId: string,
    reminderType: string | null,
    since: string,
    statuses?: readonly string[]
  ): Promise<PaymentRepositoryResult<Array<{ id: string }>>> {
    try {
      let query = this.supabase
        .from('payment_reminders')
        .select('id')
        .eq('contact_id', contactId)
        .gte('created_at', since)
        .limit(1);

      if (reminderType !== null) query = query.eq('reminder_type', reminderType);
      if (statuses?.length) query = query.in('status', statuses);

      const { data, error } = await query;

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, contactId }, 'Failed to find recent reminders for contact');
      return { data: null, error: error as Error };
    }
  }

  async findRecentByInvoice(
    invoiceId: string,
    reminderType: string | null,
    since: string,
    /**
     * Which statuses count, when the caller cares.
     *
     * Omitted means ANY row counts, which is what the overdue cron wants: it is
     * asking "did this cron already schedule one today", and a `pending` row is
     * precisely the evidence of that.
     *
     * A caller asking "has a chase actually REACHED this client" wants a
     * narrower set. `cancelled` must not count — the owner called it off, so it
     * is not occupying a slot in anyone's inbox — and nor must `failed`, which
     * never arrived. Passing the set explicitly at the call site is clearer
     * than a boolean nobody can read at a glance.
     */
    statuses?: readonly string[]
  ): Promise<PaymentRepositoryResult<Array<{ id: string }>>> {
    try {
      let query = this.supabase
        .from('payment_reminders')
        .select('id')
        .eq('invoice_id', invoiceId)
        .gte('created_at', since)
        .limit(1);

      if (reminderType !== null) query = query.eq('reminder_type', reminderType);
      if (statuses?.length) query = query.in('status', statuses);

      const { data, error } = await query;

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, invoiceId }, 'Failed to find recent invoice reminders');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Any reminder for this invoice already landing inside a window.
   *
   * ─────────────────────────────────────────────────────────────────────────────
   * The spacing floor asks this, and it asks about `scheduled_at` rather than
   * `created_at` on purpose.
   *
   * Pre-due reminders are all written in ONE burst the moment an invoice is
   * raised: a live account created rows for the 4th, 6th and 7th of October at
   * 17:51 on the 1st. Compared by creation time they are simultaneous and a
   * floor would reject every one but the first. Compared by the day they will
   * actually reach the client, which is the only thing the client experiences,
   * they are three days and two days apart.
   *
   * Cancelled rows are excluded: one the owner has already called off is not
   * occupying a slot in the client's inbox.
   *
   * ⟨unscoped-by-design⟩ — the overdue cron iterates every user's invoices and
   * the invoice id already localises ownership, the same reasoning as
   * `findRecentByInvoice` above.
   * ─────────────────────────────────────────────────────────────────────────────
   */
  async findScheduledNearInvoice(
    invoiceId: string,
    fromIso: string,
    toIso: string
  ): Promise<PaymentRepositoryResult<Array<{ id: string; scheduled_at: string }>>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_reminders')
        .select('id, scheduled_at')
        .eq('invoice_id', invoiceId)
        .neq('status', 'cancelled')
        .gte('scheduled_at', fromIso)
        .lte('scheduled_at', toIso)
        .limit(1);

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, invoiceId }, 'Failed to check reminder spacing');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Has the DEBT behind this invoice been chased, under its earlier identity?
   *
   * ─────────────────────────────────────────────────────────────────────────────
   * THE 24-HOUR FLOOR WAS BYPASSED BY CONSTRUCTION, NOT BY ACCIDENT
   *
   * A late instalment is chased on `installment_id`. Billing it raises an
   * invoice and the chase moves to `invoice_id` — a key that, on a brand-new
   * invoice, can never have any history. So `findRecentByInvoice` honestly
   * answers "never chased" about money chased an hour ago, and the floor it
   * exists to enforce does not apply.
   *
   * Measured on a live account, 26 November 2026. Three debts of ₪400, each due
   * 19 November and each chased twice in two hours:
   *
   *   13:40  instalment 338a7712 chased          (installment_id)
   *   14:40  INV-00062 raised for it, and chased (invoice_id, no history)
   *
   * The client reads two identical demands for one debt. Nothing in either
   * check is wrong on its own terms; they are simply asking about two names for
   * the same money.
   *
   * So this asks the question the client experiences: has anything been sent
   * about THIS DEBT, by whichever name it went under. The instalments an
   * invoice bills are its earlier identity, and `payment_plan_installments.
   * invoice_id` is the link.
   *
   * ⟨unscoped-by-design⟩ — same reasoning as `findRecentByInvoice`: the overdue
   * cron iterates every user's invoices and the invoice id localises ownership.
   * ─────────────────────────────────────────────────────────────────────────────
   */
  async findRecentForInvoiceDebt(
    invoiceId: string,
    reminderType: string | null,
    since: string,
    statuses?: readonly string[]
  ): Promise<PaymentRepositoryResult<Array<{ id: string }>>> {
    try {
      /*
       * Two reads rather than a join: PostgREST cannot express "reminders whose
       * installment_id is in this sub-select", and an `!inner` embed here would
       * make the reminder row conditional on a relationship that is the thing
       * being tested.
       */
      const { data: stages, error: stageError } = await this.supabase
        .from('payment_plan_installments')
        .select('id')
        .eq('invoice_id', invoiceId);

      if (stageError) throw stageError;

      /* No instalments behind it: an ad-hoc invoice has no earlier identity, so
         there is nothing this check can add. Not an error, and not a reason to
         suppress — the per-invoice check still applies at the call site. */
      if (!stages || stages.length === 0) return { data: [], error: null };

      let query = this.supabase
        .from('payment_reminders')
        .select('id')
        .in(
          'installment_id',
          stages.map((stage) => stage.id)
        )
        .gte('created_at', since)
        .limit(1);

      if (reminderType !== null) query = query.eq('reminder_type', reminderType);
      if (statuses?.length) query = query.in('status', statuses);

      const { data, error } = await query;

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, invoiceId }, 'Failed to find recent reminders for invoice debt');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Recent reminders of a type for an installment since a threshold (dedup check).
   *
   * ⟨unscoped-by-design⟩ — the overdue-items cron iterates every user's overdue
   * installments; the installment id already localises ownership.
   */
  async findRecentByInstallment(
    installmentId: string,
    reminderType: string,
    since: string
  ): Promise<PaymentRepositoryResult<Array<{ id: string }>>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_reminders')
        .select('id')
        .eq('installment_id', installmentId)
        .eq('reminder_type', reminderType)
        .gte('created_at', since)
        .limit(1);

      if (error) throw error;
      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, installmentId }, 'Failed to find recent installment reminders');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Every row a filtered reminder read matches, in pages of `REMINDER_PAGE_SIZE`.
   *
   * `page` is a factory rather than a built query because a Supabase builder
   * cannot be awaited twice. It must order by `id` and apply `.range`, which is
   * what makes the pages disjoint.
   *
   * Throws rather than returning a partial list: every caller is counting, and
   * a short count read as complete is the bug this replaced.
   */
  private async readAllPages<T>(
    page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
    label: string
  ): Promise<T[]> {
    const rows: T[] = [];
    for (let offset = 0; ; offset += REMINDER_PAGE_SIZE) {
      const { data, error } = await page(offset, offset + REMINDER_PAGE_SIZE - 1);
      if (error) throw error;
      const batch = data ?? [];
      rows.push(...batch);
      if (rows.length > REMINDER_READ_CEILING) {
        throw new Error(`${label} passed its ceiling of ${REMINDER_READ_CEILING} reminder rows`);
      }
      /* A short page is the end of the data, which is the only honest stop. */
      if (batch.length < REMINDER_PAGE_SIZE) break;
    }
    return rows;
  }

  /**
   * How many payment reminder EMAILS the platform sent on its own since `since`.
   *
   * Emails, not rows: one chase can name several invoices and writes a row for
   * each ("three rows, one email"), so rows to the same contact in the same
   * minute are one email. A chase the owner sent by pressing the button carries
   * `metadata.askedByAPerson` and is the owner's work, not the team's.
   *
   * `created_at` stands in where `sent_at` is null, which is every invoice
   * chase written before `create` stopped dropping it.
   */
  async countAutomaticEmailsSince(userId: string, since: Date): Promise<PaymentRepositoryResult<number>> {
    try {
      const iso = since.toISOString();
      const data = await this.readAllPages<{
        contact_id: string;
        sent_at: string | null;
        created_at: string | null;
        metadata: Record<string, unknown> | null;
      }>(
        (from, to) =>
          this.supabase
            .from('payment_reminders')
            .select('contact_id, sent_at, created_at, metadata')
            .eq('user_id', userId)
            .eq('status', 'sent')
            .or(`sent_at.gte.${iso},and(sent_at.is.null,created_at.gte.${iso})`)
            .order('id', { ascending: true })
            .range(from, to),
        'countAutomaticEmailsSince'
      );

      const emails = new Set<string>();
      for (const row of data ?? []) {
        const meta = (row.metadata ?? {}) as Record<string, unknown>;
        if (meta.askedByAPerson === true) continue;
        const at = String(row.sent_at ?? row.created_at ?? '').slice(0, 16);
        emails.add(`${row.contact_id}|${at}`);
      }
      return { data: emails.size, error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to count automatic reminder emails');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The reminder EMAILS the platform sent on its own since `since`, newest
   * first, for the team's work log. One entry per email, by the same rule as
   * `countAutomaticEmailsSince`; owner-pressed chases left out.
   */
  async listAutomaticEmailsSince(
    userId: string,
    since: Date,
    limit = 60
  ): Promise<PaymentRepositoryResult<{ contact_id: string; at: string }[]>> {
    try {
      const iso = since.toISOString();
      const { data, error } = await this.supabase
        .from('payment_reminders')
        .select('contact_id, sent_at, created_at, metadata')
        .eq('user_id', userId)
        .eq('status', 'sent')
        .or(`sent_at.gte.${iso},and(sent_at.is.null,created_at.gte.${iso})`)
        .limit(500);

      if (error) throw error;

      const emails = new Map<string, { contact_id: string; at: string }>();
      for (const row of data ?? []) {
        if (((row.metadata ?? {}) as Record<string, unknown>).askedByAPerson === true) continue;
        const at = String(row.sent_at ?? row.created_at ?? '');
        const key = `${row.contact_id}|${at.slice(0, 16)}`;
        if (!emails.has(key)) emails.set(key, { contact_id: row.contact_id as string, at });
      }
      return {
        data: [...emails.values()].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit),
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to list automatic reminder emails');
      return { data: null, error: error as Error };
    }
  }

  /**
   * When the platform reminded about each of these invoices on its own, since
   * `since`. Reminders the owner sent by pressing the button are left out, as
   * in `countAutomaticEmailsSince`. `created_at` stands in for a null `sent_at`.
   */
  async automaticSendsForInvoices(
    userId: string,
    invoiceIds: string[],
    since: Date
  ): Promise<PaymentRepositoryResult<{ invoice_id: string; at: string }[]>> {
    if (invoiceIds.length === 0) return { data: [], error: null };
    try {
      const data = await this.readAllPages<{
        invoice_id: string;
        sent_at: string | null;
        created_at: string | null;
        metadata: Record<string, unknown> | null;
      }>(
        (from, to) =>
          this.supabase
            .from('payment_reminders')
            .select('invoice_id, sent_at, created_at, metadata')
            .eq('user_id', userId)
            .eq('status', 'sent')
            .in('invoice_id', invoiceIds)
            /* A scheduled reminder is created days before it is sent, so the
               window is on `sent_at`, with `created_at` only where that is null. */
            .or(`sent_at.gte.${since.toISOString()},and(sent_at.is.null,created_at.gte.${since.toISOString()})`)
            .order('id', { ascending: true })
            .range(from, to),
        'automaticSendsForInvoices'
      );

      return {
        data: (data ?? [])
          .filter(row => ((row.metadata ?? {}) as Record<string, unknown>).askedByAPerson !== true)
          .map(row => ({ invoice_id: row.invoice_id as string, at: String(row.sent_at ?? row.created_at) })),
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to read reminders for invoices');
      return { data: null, error: error as Error };
    }
  }
}

// Singleton export
export const paymentReminderRepository = new PaymentReminderRepository();
