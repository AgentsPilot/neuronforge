/**
 * Payment Plan Repository
 *
 * Handles database operations for:
 * 1. Payment plan templates
 * 2. Payment plan installments
 *
 * Follows the repository pattern defined in REPOSITORY_STRATEGY.md
 * Supports multi-currency and multiple payment processors.
 */

import { SupabaseClient, type PostgrestError } from '@supabase/supabase-js';
import { planSchedule, type PlanFrequency } from '@/lib/payments/planSchedule';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ service: 'PaymentPlanRepository' });

// ==================== TYPES ====================

/**
 * How often an instalment falls due.
 *
 * Four, matching `scheduling_services.installment_frequency`, whose CHECK
 * constraint has always allowed quarterly. This type listed three while the
 * service offering the plan could be quarterly — so a plan somebody chose was
 * refused by the compiler on the way to a column that would have taken it
 * (`payment_plans.installment_frequency` is plain TEXT with no constraint).
 */
export type InstallmentFrequency = 'weekly' | 'biweekly' | 'monthly' | 'quarterly';

/**
 * The five states a stage or instalment can be in.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `'billed'` IS ONE OF THEM, AND THIS TYPE DENIED IT.
 *
 * It means: an invoice has been raised for this stage and is with the client,
 * who has not paid it yet. It sits between `pending` (no invoice exists) and
 * `paid`. Two places write it — `ProposalAcceptanceService` on acceptance and
 * `PaymentStageBillingService.billStage` — and three read it, including the
 * reminder sender, whose comment records that *not* listing it there "was a
 * live hole".
 *
 * So the data has had five states for some time; only this union and the column
 * comment in `20260723_enhance_payments.sql:149` still said four. The cost was
 * not theoretical: writing it raised TS2322 at `ProposalAcceptanceService.ts:223`
 * on a line that was correct, and any `switch` over this type compiled as
 * exhaustive while silently having no arm for the state a stage is in for the
 * whole window between being invoiced and being paid.
 *
 * `payment_plan_installments.status` is plain TEXT with no CHECK constraint, so
 * the database never objected — which is why the drift went unnoticed.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export type InstallmentStatus = 'pending' | 'billed' | 'paid' | 'overdue' | 'cancelled';

export interface PaymentPlan {
  id: string;
  user_id: string;
  service_id: string | null;
  name: string;
  description: string | null;
  total_amount: number;
  currency: string;
  supported_currencies: string[];
  installment_count: number;
  installment_amount: number;
  installment_frequency: InstallmentFrequency;
  allowed_processors: string[];
  preferred_processor: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PaymentPlanInsert {
  user_id: string;
  service_id?: string | null;
  name: string;
  description?: string | null;
  total_amount: number;
  currency: string;
  supported_currencies?: string[];
  installment_count: number;
  installment_amount: number;
  installment_frequency: InstallmentFrequency;
  allowed_processors?: string[];
  preferred_processor?: string | null;
  is_active?: boolean;
}

export interface PaymentPlanUpdate {
  name?: string;
  description?: string | null;
  total_amount?: number;
  currency?: string;
  supported_currencies?: string[];
  installment_count?: number;
  installment_amount?: number;
  installment_frequency?: InstallmentFrequency;
  allowed_processors?: string[];
  preferred_processor?: string | null;
  is_active?: boolean;
}

export interface PaymentPlanInstallment {
  id: string;
  user_id: string;
  payment_plan_id: string;
  booking_id: string | null;
  contact_id: string | null;
  installment_number: number;
  amount: number;
  currency: string;
  due_date: string;
  status: InstallmentStatus;
  paid_at: string | null;
  payment_method: string | null;
  processor_type: string | null;
  transaction_id: string | null;
  retry_count: number;
  last_retry_at: string | null;
  next_retry_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PaymentPlanInstallmentInsert {
  user_id: string;
  payment_plan_id: string;
  booking_id?: string | null;
  /**
   * The one APPOINTMENT this stage bills, for a package billed per session.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `booking_id` cannot answer this on its own any more. A package is one
   * booking with six meetings (20261085 and PACKAGE_MEETINGS_PHASE_5), so six
   * stages share one `booking_id` and a lookup keyed on it finds all six —
   * which bills the wrong session, or the same session twice.
   *
   * Both are set: `booking_id` stays the container, because every query that
   * asks "what does this job still owe" goes through it, and this says WHICH
   * of its meetings. NULL for an ordinary stage, which bills a job rather than
   * an appointment.
   *
   * Column added in 20261074 and backfilled; this is the type catching up with
   * it, which is why the one caller that wrote it had to bypass the repository.
   * ───────────────────────────────────────────────────────────────────────────
   */
  meeting_id?: string | null;
  contact_id?: string | null;
  installment_number: number;
  amount: number;
  currency: string;
  /**
   * When this stage falls due, or NULL when nothing decides that yet.
   *
   * A milestone plan bills its later stages when the owner says the work
   * happened, so they have no date until then — see `trigger`. Typed as
   * required-and-non-null before, which is why the one caller that writes
   * milestones bypassed this repository and inserted directly.
   */
  due_date: string | null;
  status?: InstallmentStatus;
  /** The quote this stage came from, when it came from one. */
  proposal_id?: string | null;
  /** What the client sees on the invoice for this stage, e.g. "Deposit". */
  label?: string | null;
  /**
   * 'date' bills on `due_date`; 'manual' waits for the owner to mark the work
   * done. Milestone plans use both — a dated deposit, then manual stages.
   */
  trigger?: 'date' | 'manual' | null;
}

export interface PaymentPlanInstallmentUpdate {
  /**
   * The invoice raised for this stage.
   *
   * The column has always existed and the proposal flow has always written it;
   * it was simply missing from this type, so the one caller that sets it went
   * around the repository to do so.
   */
  invoice_id?: string | null;
  amount?: number;
  due_date?: string;
  status?: InstallmentStatus;
  paid_at?: string | null;
  payment_method?: string | null;
  processor_type?: string | null;
  transaction_id?: string | null;
  retry_count?: number;
  last_retry_at?: string | null;
  next_retry_at?: string | null;
}

export interface PaymentPlanRepositoryResult<T> {
  data: T | null;
  error: Error | null;
}

// ── Stripe webhook and plan binding: period shapes (CF-5 PR 4) ───────────────
// The queries the Stripe webhook and `bindPlanSubscription` issued inline
// before they moved here (docs/workplans/BUSINESS_OS_WEBHOOK_CONNECT_REPOSITORIES_WORKPLAN.md
// §7.3.5). Column lists are fixed inside each method; no caller chooses one.

/** What the webhook records on a period Stripe collected: Stripe's invoice and our payment row. */
export interface WebhookPeriodPayment {
  stripeInvoiceId: string;
  transactionId: string | null;
}

/** The next unpaid period of a plan: when it falls due and how much. */
export type WebhookNextPeriod = Pick<PaymentPlanInstallment, 'due_date' | 'amount'>;

/**
 * One projected period of a plan that `bindPlanSubscription` has just bounded.
 * The caller builds it as an object literal, so an extra key fails `tsc`
 * (SA C-3). `subscription_id` is the `payment_plan_subscriptions` row id.
 */
export interface NewProjectedPeriodRow {
  user_id: string;
  payment_plan_id: string;
  subscription_id: string;
  booking_id: string | null;
  contact_id: string | null;
  installment_number: number;
  amount: number;
  currency: string;
  due_date: string;
  status: 'pending';
}

/**
 * supabase-js's result, passed through unchanged (the same error object). The
 * CF-5 PR 4 methods neither catch nor log (see their sections).
 */
export interface WebhookInstallmentResult<T> {
  data: T | null;
  error: PostgrestError | null;
}

/**
 * Who a plan period belongs to: its owner, booking and client. Read by
 * `recordPlanPeriodPaid` when the subscription row has not been linked to its
 * booking yet but the period has.
 */
export type PlanPeriodLinks = Pick<PaymentPlanInstallment, 'user_id' | 'booking_id' | 'contact_id'>;

/**
 * A period of a card plan that no bill names yet: `pending`, `invoice_id` NULL.
 * What `findUnbilledPeriodsOfSubscription` returns, so a bill Stripe raised can
 * be joined to the period it is for. See `lib/payments/planPeriodBill.ts`.
 */
export type UnbilledPlanPeriod = Pick<PaymentPlanInstallment, 'id' | 'user_id' | 'installment_number'>;

/** A head-only count, as supabase-js answers it. */
export interface ProjectedPeriodCountResult {
  count: number | null;
  error: PostgrestError | null;
}

// ==================== PAYMENT PLAN REPOSITORY ====================

export class PaymentPlanRepository {
  private supabase: SupabaseClient;

  constructor(supabaseClient: SupabaseClient) {
    this.supabase = supabaseClient;
  }

  // ==================== PLAN OPERATIONS ====================

  /**
   * Create a new payment plan
   */
  async create(plan: PaymentPlanInsert): Promise<PaymentPlanRepositoryResult<PaymentPlan>> {
    try {
      logger.info({ userId: plan.user_id, planName: plan.name }, 'Creating payment plan');

      const { data, error } = await this.supabase
        .from('payment_plans')
        .insert({
          ...plan,
          supported_currencies: plan.supported_currencies || [plan.currency],
          allowed_processors: plan.allowed_processors || ['stripe', 'paypal', 'square', 'manual'],
          is_active: plan.is_active ?? true
        })
        .select()
        .single();

      if (error) throw error;

      logger.info({ planId: data.id, userId: plan.user_id }, 'Payment plan created');
      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, userId: plan.user_id }, 'Failed to create payment plan');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Find plan by ID
   */
  async findById(id: string, userId: string): Promise<PaymentPlanRepositoryResult<PaymentPlan>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plans')
        .select('*')
        .eq('id', id)
        .eq('user_id', userId)
        .single();

      if (error) throw error;

      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, planId: id, userId }, 'Failed to find payment plan');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Ownership oracle: the plan's id if `userId` owns it, else null.
   *
   * For service-role paths that were handed a plan id by someone else
   * (`bindPlanSubscription` vets the metadata `payment_plan_id` with it, Fix-1b).
   * `id` and `user_id` only; not found is a normal answer and is not logged. No
   * `is_active` / `deleted_at` filter: this answers "whose is it".
   */
  async findOwnedId(
    id: string,
    userId: string
  ): Promise<PaymentPlanRepositoryResult<string>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plans')
        .select('id')
        .eq('id', id)
        .eq('user_id', userId)
        .maybeSingle();

      if (error) throw error;

      return { data: data?.id ?? null, error: null };
    } catch (error) {
      logger.error({ err: error, planId: id, userId }, 'Failed to check payment plan ownership');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Find plans by service ID
   */
  async findByServiceId(serviceId: string, userId: string): Promise<PaymentPlanRepositoryResult<PaymentPlan[]>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plans')
        .select('*')
        .eq('service_id', serviceId)
        .eq('user_id', userId)
        .eq('is_active', true)
        .order('created_at', { ascending: false });

      if (error) throw error;

      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, serviceId, userId }, 'Failed to find plans by service');
      return { data: null, error: error as Error };
    }
  }

  /**
   * List all plans for a user
   */
  async list(
    userId: string,
    options: {
      serviceId?: string;
      isActive?: boolean;
      currency?: string;
      limit?: number;
      offset?: number;
    } = {}
  ): Promise<PaymentPlanRepositoryResult<PaymentPlan[]>> {
    try {
      const { serviceId, isActive, currency, limit = 50, offset = 0 } = options;

      let query = this.supabase
        .from('payment_plans')
        .select('*')
        .eq('user_id', userId);

      if (serviceId) {
        query = query.eq('service_id', serviceId);
      }

      if (isActive !== undefined) {
        query = query.eq('is_active', isActive);
      }

      if (currency) {
        query = query.contains('supported_currencies', [currency]);
      }

      query = query
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      const { data, error } = await query;

      if (error) throw error;

      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, userId, options }, 'Failed to list payment plans');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Update a payment plan
   */
  async update(
    id: string,
    userId: string,
    updates: PaymentPlanUpdate
  ): Promise<PaymentPlanRepositoryResult<PaymentPlan>> {
    try {
      logger.info({ planId: id, userId }, 'Updating payment plan');

      const { data, error } = await this.supabase
        .from('payment_plans')
        .update({
          ...updates,
          updated_at: new Date().toISOString()
        })
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;

      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, planId: id, userId }, 'Failed to update payment plan');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Soft delete (deactivate) a payment plan
   */
  async delete(id: string, userId: string): Promise<PaymentPlanRepositoryResult<void>> {
    try {
      logger.info({ planId: id, userId }, 'Deactivating payment plan');

      const { error } = await this.supabase
        .from('payment_plans')
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId);

      if (error) throw error;

      return { data: null, error: null };
    } catch (error) {
      logger.error({ err: error, planId: id, userId }, 'Failed to delete payment plan');
      return { data: null, error: error as Error };
    }
  }

  // ==================== INSTALLMENT OPERATIONS ====================

  /**
   * Create installments for a booking
   * Generates the full installment schedule based on the plan
   */
  async createInstallmentsForBooking(
    planId: string,
    userId: string,
    contactId: string,
    startDate: string,
    options: {
      bookingId?: string;
      currency?: string;
      customAmount?: number;
    } = {}
  ): Promise<PaymentPlanRepositoryResult<PaymentPlanInstallment[]>> {
    try {
      const { bookingId, currency, customAmount } = options;

      // Get the plan
      const planResult = await this.findById(planId, userId);
      if (planResult.error || !planResult.data) {
        throw planResult.error || new Error('Plan not found');
      }
      const plan = planResult.data;

      // Determine currency
      const installmentCurrency = currency || plan.currency;
      if (!plan.supported_currencies.includes(installmentCurrency)) {
        throw new Error(`Currency ${installmentCurrency} is not supported by this plan`);
      }

      const totalAmount = customAmount || plan.total_amount;

      /**
       * The split, in minor units, from the tested schedule.
       *
       * This did the arithmetic in floats: `100 / 3` gave three amounts summing
       * to 99.99, and the correction that followed produced
       * `33.340000000000005`, which only survived because a DECIMAL(10,2)
       * column rounded it back. For a three-decimal currency there is no such
       * rescue, and for JPY it produced fractional yen in a column that cannot
       * hold them.
       *
       * `planSchedule` works in minor units throughout, puts the remainder on
       * the final period, and is verified across 72 frequency/count/currency
       * combinations to collect exactly the total.
       */
      const schedule = planSchedule(
        totalAmount,
        installmentCurrency,
        plan.installment_frequency as PlanFrequency,
        plan.installment_count,
        new Date(startDate)
      );

      const installments: PaymentPlanInstallmentInsert[] = schedule.installments.map(period => ({
        user_id: userId,
        payment_plan_id: planId,
        booking_id: bookingId || null,
        contact_id: contactId,
        installment_number: period.installmentNumber,
        amount: period.amount,
        currency: installmentCurrency,
        due_date: period.dueDate.toISOString().split('T')[0],
        status: 'pending' as const
      }));

      logger.info({
        userId,
        planId,
        contactId,
        bookingId,
        installmentCount: installments.length
      }, 'Creating installments for booking');

      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .insert(installments)
        .select();

      if (error) throw error;

      logger.info({ userId, planId, created: data?.length }, 'Installments created');
      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, planId, userId, contactId }, 'Failed to create installments');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get installments for a plan application
   */
  async getInstallments(
    planId: string,
    userId: string,
    options: {
      contactId?: string;
      bookingId?: string;
      status?: InstallmentStatus;
    } = {}
  ): Promise<PaymentPlanRepositoryResult<PaymentPlanInstallment[]>> {
    try {
      const { contactId, bookingId, status } = options;

      let query = this.supabase
        .from('payment_plan_installments')
        .select('*')
        .eq('payment_plan_id', planId)
        .eq('user_id', userId);

      if (contactId) {
        query = query.eq('contact_id', contactId);
      }

      if (bookingId) {
        query = query.eq('booking_id', bookingId);
      }

      if (status) {
        query = query.eq('status', status);
      }

      query = query.order('installment_number', { ascending: true });

      const { data, error } = await query;

      if (error) throw error;

      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, planId, userId }, 'Failed to get installments');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get all installments for a contact
   */
  async getContactInstallments(
    contactId: string,
    userId: string,
    options: {
      status?: InstallmentStatus;
      limit?: number;
      offset?: number;
    } = {}
  ): Promise<PaymentPlanRepositoryResult<PaymentPlanInstallment[]>> {
    try {
      const { status, limit = 50, offset = 0 } = options;

      let query = this.supabase
        .from('payment_plan_installments')
        .select('*')
        .eq('contact_id', contactId)
        .eq('user_id', userId);

      if (status) {
        query = query.eq('status', status);
      }

      query = query
        .order('due_date', { ascending: true })
        .range(offset, offset + limit - 1);

      const { data, error } = await query;

      if (error) throw error;

      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, contactId, userId }, 'Failed to get contact installments');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Mark an installment as paid
   */
  async markInstallmentPaid(
    installmentId: string,
    userId: string,
    paymentDetails: {
      paymentMethod: string;
      processorType?: string;
      transactionId?: string;
    }
  ): Promise<PaymentPlanRepositoryResult<PaymentPlanInstallment>> {
    try {
      logger.info({ installmentId, userId }, 'Marking installment as paid');

      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .update({
          status: 'paid',
          paid_at: new Date().toISOString(),
          payment_method: paymentDetails.paymentMethod,
          processor_type: paymentDetails.processorType || null,
          transaction_id: paymentDetails.transactionId || null,
          next_retry_at: null, // Clear any scheduled retry
          updated_at: new Date().toISOString()
        })
        .eq('id', installmentId)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;

      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, installmentId, userId }, 'Failed to mark installment as paid');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Update an installment
   */
  /**
   * Write a whole schedule of stages at once.
   *
   * One statement rather than a loop: a half-written schedule bills a client
   * for part of what they agreed, and there is no sensible way to unwind it
   * afterwards. A single insert either records the plan or records nothing.
   *
   * `createInstallmentsForBooking` above cannot serve this: it DERIVES the
   * schedule from a plan and a start date, which suits a recurring plan and
   * cannot express milestones the owner priced individually. This takes rows
   * that have already been decided.
   */
  async createInstallments(
    rows: PaymentPlanInstallmentInsert[]
  ): Promise<PaymentPlanRepositoryResult<PaymentPlanInstallment[]>> {
    try {
      if (rows.length === 0) return { data: [], error: null };

      logger.info(
        { userId: rows[0].user_id, planId: rows[0].payment_plan_id, count: rows.length },
        'Creating installments'
      );

      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .insert(rows)
        .select();

      if (error) throw error;

      return { data: data ?? [], error: null };
    } catch (error) {
      logger.error(
        { err: error, userId: rows[0]?.user_id, planId: rows[0]?.payment_plan_id },
        'Failed to create installments'
      );
      return { data: null, error: error as Error };
    }
  }

  async updateInstallment(
    installmentId: string,
    userId: string,
    updates: PaymentPlanInstallmentUpdate
  ): Promise<PaymentPlanRepositoryResult<PaymentPlanInstallment>> {
    try {
      logger.info({ installmentId, userId }, 'Updating installment');

      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .update({
          ...updates,
          updated_at: new Date().toISOString()
        })
        .eq('id', installmentId)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;

      return { data, error: null };
    } catch (error) {
      logger.error({ err: error, installmentId, userId }, 'Failed to update installment');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get overdue installments for a user
   */
  async getOverdueInstallments(userId: string): Promise<PaymentPlanRepositoryResult<PaymentPlanInstallment[]>> {
    try {
      const today = new Date().toISOString().split('T')[0];

      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .select('*')
        .eq('user_id', userId)
        .eq('status', 'pending')
        .lt('due_date', today)
        .order('due_date', { ascending: true });

      if (error) throw error;

      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to get overdue installments');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get installments due soon (for reminders)
   */
  async getInstallmentsDueSoon(
    userId: string,
    daysAhead: number
  ): Promise<PaymentPlanRepositoryResult<PaymentPlanInstallment[]>> {
    try {
      const today = new Date();
      const targetDate = new Date(today);
      targetDate.setDate(targetDate.getDate() + daysAhead);

      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .select('*')
        .eq('user_id', userId)
        .eq('status', 'pending')
        .gte('due_date', today.toISOString().split('T')[0])
        .lte('due_date', targetDate.toISOString().split('T')[0])
        .order('due_date', { ascending: true });

      if (error) throw error;

      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, userId, daysAhead }, 'Failed to get installments due soon');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get installments needing retry
   */
  async getInstallmentsForRetry(userId: string): Promise<PaymentPlanRepositoryResult<PaymentPlanInstallment[]>> {
    try {
      const now = new Date().toISOString();

      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .select('*')
        .eq('user_id', userId)
        .eq('status', 'pending')
        .not('next_retry_at', 'is', null)
        .lte('next_retry_at', now)
        .order('next_retry_at', { ascending: true });

      if (error) throw error;

      return { data: data || [], error: null };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to get installments for retry');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Stop chasing the quote stages nobody will ever collect, for one booking.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * DISTINCT FROM `cancelInstallments`, which scopes by plan + contact and
   * answers with a count. This one scopes by BOOKING and returns the ROWS,
   * because the caller has to bring the plan's stored totals into line with
   * what it just closed and cannot do that from a number.
   *
   * `subscription_id IS NULL` is the whole safety of it. Those rows are a
   * quote's milestones, which only ever become money if somebody invoices them.
   * A subscription's projected periods are real money still arriving on a live
   * plan, are not this function's business, and are left exactly as they are.
   *
   * EVERYTHING NOT SETTLED, not just `pending`. A stage that had been BILLED —
   * an invoice raised, nobody paid — stayed open on a cancelled booking while
   * this matched only `pending`, leaving the stage disagreeing with its own
   * voided invoice: "billed" on a booking that is off. `paid` is never
   * rewritten; it records money that arrived. Same rule as `cancelQuoteStages`
   * and `stopBookingPlan`, so the three ways of calling work off leave the same
   * state behind.
   *
   * THE REASON TRAVELS. One namespace with every other cancellation surface
   * (`20260930_installment_cancel_reason`), which is what lets one report union
   * them without a translation layer.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async cancelOpenStagesForBooking(
    bookingId: string,
    userId: string,
    cancellation: {
      reason?: string | null;
      note?: string | null;
      by?: string | null;
    } = {}
  ): Promise<
    PaymentPlanRepositoryResult<
      Array<{ id: string; amount: number | null; payment_plan_id: string | null }>
    >
  > {
    try {
      const now = new Date().toISOString();
      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .update({
          status: 'cancelled',
          cancel_reason: cancellation.reason ?? null,
          cancel_note: cancellation.note ?? null,
          cancelled_by: cancellation.by ?? 'owner',
          cancelled_at: now,
          // The retry scheduler reads this; a cancelled period must not be retried.
          next_retry_at: null,
          updated_at: now,
        })
        .eq('user_id', userId)
        .eq('booking_id', bookingId)
        .not('status', 'in', '(paid,cancelled)')
        .is('subscription_id', null)
        /* `amount` and `payment_plan_id` so the plan can be brought into line
           by the caller. The id alone was enough only while nothing did. */
        .select('id, amount, payment_plan_id');

      if (error) throw error;
      return {
        data: (data ?? []) as Array<{
          id: string;
          amount: number | null;
          payment_plan_id: string | null;
        }>,
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, bookingId, userId }, 'Failed to close the unbilled stages for a booking');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The periods of a booking's plan that are still owed.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * READ SEPARATELY FROM THE CLOSE, and that separation is the caller's whole
   * mechanism: each period's invoice has to be voided individually, and a bulk
   * update would leave nothing to iterate. The ids this returns are what
   * `cancelStagesByIds` then closes, so the close agrees with the voids.
   *
   * NO `subscription_id` FILTER, deliberately — and this is the one difference
   * from `cancelOpenStagesForBooking` a later "consistency" fix would reach for.
   * `stopBookingPlan` delegates a LIVE Stripe plan to `cancelPlan` and returns;
   * the only subscription that reaches this read is a STOPPED one, whose
   * remaining periods nobody will collect and which must be closed like any
   * other. Adding `is('subscription_id', null)` here would silently leave them
   * open, so the unit test asserts the filter's ABSENCE.
   *
   * EVERYTHING NOT SETTLED. `paid` records money that arrived and `cancelled`
   * is already done; a `billed` period — invoice raised, nobody paid — is still
   * owed and must come back. Same rule as `cancelOpenStagesForBooking` and
   * `cancelQuoteStages`, so the three ways of calling work off agree.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async findOpenPeriodsForBooking(
    bookingId: string,
    userId: string
  ): Promise<
    PaymentPlanRepositoryResult<
      Array<{ id: string; invoice_id: string | null; installment_number: number }>
    >
  > {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .select('id, invoice_id, installment_number')
        .eq('user_id', userId)
        .eq('booking_id', bookingId)
        .not('status', 'in', '(paid,cancelled)');

      if (error) throw error;
      return {
        data: (data ?? []) as Array<{
          id: string;
          invoice_id: string | null;
          installment_number: number;
        }>,
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, bookingId, userId }, 'Failed to read the open periods for a booking');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Close exactly these periods, by id.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * BY ID, NOT BY BOOKING, and that is the correctness of it. The caller has
   * just voided one invoice per period; closing the rows it read — rather than
   * re-deriving them from `booking_id` — is what stops a period written between
   * the read and the close from being cancelled with its invoice left standing.
   * `cancelOpenStagesForBooking` is the booking-scoped transition and is NOT
   * interchangeable with this one: it also filters `subscription_id IS NULL`
   * and returns the rows.
   *
   * `user_id` stays on the update as well as the read. The ids came from a
   * scoped read, so this is belt and braces — but an id list is exactly the
   * shape that would carry a stranger's row if a caller ever built it from
   * somewhere else.
   *
   * Answers with nothing. The caller already knows how many it asked to close
   * and reads only the error; making this return a count would mean adding a
   * `.select()` to a write that today returns none.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async cancelStagesByIds(
    ids: readonly string[],
    userId: string,
    cancellation: {
      reason?: string | null;
      note?: string | null;
      by?: string | null;
    } = {}
  ): Promise<PaymentPlanRepositoryResult<null>> {
    /* An empty list would become `in.()`, which PostgREST rejects. Nothing to
       close is not an error — the caller's own early return says the same. */
    if (ids.length === 0) return { data: null, error: null };

    try {
      const now = new Date().toISOString();
      const { error } = await this.supabase
        .from('payment_plan_installments')
        .update({
          status: 'cancelled',
          cancel_reason: cancellation.reason ?? null,
          cancel_note: cancellation.note ?? null,
          cancelled_by: cancellation.by ?? 'owner',
          cancelled_at: now,
          // The retry scheduler reads this; a cancelled period must not be retried.
          next_retry_at: null,
          updated_at: now,
        })
        .in('id', ids as string[])
        .eq('user_id', userId);

      if (error) throw error;
      return { data: null, error: null };
    } catch (error) {
      logger.error({ err: error, userId, count: ids.length }, 'Failed to close the plan periods');
      return { data: null, error: error as Error };
    }
  }


  /**
   * The stages of a QUOTE that have already been invoiced.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Scoped by `proposal_id`, which is the one thing a milestone quote's stages
   * always have. `cancelBooking` scopes by `booking_id` and `cancelPlan` by
   * `subscription_id`; a quote raised from the CRM rather than an appointment
   * has neither, which is the gap `cancelQuoteStages` exists to close.
   *
   * EVERY STAGE WITH AN INVOICE, not only the ones still asking for money. The
   * caller pushes all of them into `stageInvoiceIds` BEFORE testing liveness,
   * and two things read that list afterwards: the loose-invoice sweep's dedupe,
   * and the refund targets. The paid ones are precisely the stages with money to
   * give back, so narrowing this to live invoices would drop them from both.
   *
   * `subscription_id IS NULL` keeps a live plan's projected periods out. That is
   * real money still arriving, it is not this path's business, and it is the
   * same exclusion `cancelOpenStagesForBooking` makes — which is what lets the
   * two be scoped loosely without colliding.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async findBilledStagesForProposal(
    proposalId: string,
    userId: string
  ): Promise<PaymentPlanRepositoryResult<Array<{ id: string; invoice_id: string | null }>>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .select('id, invoice_id')
        .eq('user_id', userId)
        .eq('proposal_id', proposalId)
        .not('invoice_id', 'is', null)
        .is('subscription_id', null);

      if (error) throw error;
      return {
        data: (data ?? []) as Array<{ id: string; invoice_id: string | null }>,
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, proposalId, userId }, 'Failed to read the billed stages of a quote');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Take a quote's remaining stages off the books.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The proposal-scoped twin of `cancelOpenStagesForBooking`, and deliberately
   * a SEPARATE method rather than a `by` parameter on it: the two differ only
   * in which column they scope on, and a method that took either would let one
   * caller pass neither.
   *
   * Returns the ROWS, not a count, because the caller has to bring the plan's
   * stored `total_amount` and `installment_count` into line with what was just
   * closed — `lowerPlansForCancelledStages` eats these rows — and cannot do that
   * from a number.
   *
   * EVERYTHING NOT SETTLED, which includes the BILLED ones. This read
   * `.eq('status', 'pending')` once, on the reasoning that a billed stage is
   * represented by the invoice voided before it. True of the money, false of the
   * record: it left stage 2 of a stopped quote reading `billed`, shown as unpaid
   * in the drawer with nothing left to pay, and still counted as owed because
   * only `paid` and `cancelled` are settled. `paid` is never rewritten — that
   * records money that actually arrived.
   *
   * THE REASON TRAVELS, in one namespace with every other cancellation surface
   * (`20260930_installment_cancel_reason`) — which is what lets a single report
   * union them without a translation layer. The owner has already answered on
   * the stop dialog, so writing `cancelled` without it would throw the answer
   * away at the last step.
   *
   * `amount` and `payment_plan_id` are typed loosely to match
   * `cancelOpenStagesForBooking`. Both are `NOT NULL` in the database, and both
   * methods feed the same consumer; two shapes for one consumer is worse than
   * one loose shape. They tighten together or not at all.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async cancelOpenStagesForProposal(
    proposalId: string,
    userId: string,
    cancellation: {
      reason?: string | null;
      note?: string | null;
      by?: string | null;
    } = {}
  ): Promise<
    PaymentPlanRepositoryResult<
      Array<{ id: string; amount: number | null; payment_plan_id: string | null }>
    >
  > {
    try {
      const now = new Date().toISOString();
      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .update({
          status: 'cancelled',
          cancel_reason: cancellation.reason ?? null,
          cancel_note: cancellation.note ?? null,
          cancelled_by: cancellation.by ?? 'owner',
          cancelled_at: now,
          // The retry scheduler reads this; a cancelled stage must not be retried.
          next_retry_at: null,
          updated_at: now,
        })
        .eq('user_id', userId)
        .eq('proposal_id', proposalId)
        .not('status', 'in', '(paid,cancelled)')
        .is('subscription_id', null)
        .select('id, amount, payment_plan_id');

      if (error) throw error;
      return {
        data: (data ?? []) as Array<{
          id: string;
          amount: number | null;
          payment_plan_id: string | null;
        }>,
        error: null,
      };
    } catch (error) {
      logger.error({ err: error, proposalId, userId }, 'Failed to close the open stages of a quote');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Stamp a booking's FIRST plan period with the invoice raised for it.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * BY BOOKING, and that is the correctness of it. The plan row is the
   * SERVICE's and is shared by every booking of it, so scoping on
   * `payment_plan_id` + `installment_number` alone would stamp period 1 of
   * every other client's booking on the same service with this client's
   * invoice — and then none of them would ever be billed.
   *
   * An unstamped period is eligible for the reminder sweep the moment it is
   * written, so every line between writing the schedule and stamping it is a
   * window in which the client could be invoiced twice. The caller stamps
   * before its Stripe round trip to leave the narrowest one available.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async stampFirstPeriodInvoice(
    planId: string,
    bookingId: string,
    userId: string,
    invoiceId: string
  ): Promise<PaymentPlanRepositoryResult<null>> {
    try {
      /*
       * BILLED, as every other billing writer marks a period it raised an
       * invoice for (`PaymentStageBillingService`, `ProposalAcceptanceService`,
       * `linkPeriodToExistingBill`). Left `pending`, period 1 counted as unpaid
       * beside its own unpaid invoice, so the chat's "how much does X owe"
       * counted the first payment twice, and the overnight sweep moved it to
       * `overdue` and chased it as an instalment too (money audit 2026-12-11,
       * #9). Its money is chased through its invoice, as for any billed period.
       *
       * Only from `pending`: the period was written `pending` lines before
       * this, and a period somebody already paid or cancelled is never
       * knocked back.
       */
      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .update({ invoice_id: invoiceId, status: 'billed', updated_at: new Date().toISOString() })
        .eq('payment_plan_id', planId)
        .eq('booking_id', bookingId)
        .eq('installment_number', 1)
        .eq('user_id', userId)
        .eq('status', 'pending')
        .select('id');

      if (error) throw error;
      /* Nothing matched (period 1 missing, or no longer pending): the invoice
         is NOT linked to its period, so the caller's "may be billed twice"
         error must fire rather than this reading as a success. */
      if (!data || data.length === 0) {
        throw new Error('No pending first plan period was stamped with its invoice');
      }
      return { data: null, error: null };
    } catch (error) {
      return { data: null, error: error as Error };
    }
  }

  /**
   * Cancel all pending installments for a plan application
   */
  async cancelInstallments(
    planId: string,
    contactId: string,
    userId: string
  ): Promise<PaymentPlanRepositoryResult<number>> {
    try {
      logger.info({ planId, contactId, userId }, 'Cancelling installments');

      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .update({
          status: 'cancelled',
          next_retry_at: null,
          updated_at: new Date().toISOString()
        })
        .eq('payment_plan_id', planId)
        .eq('contact_id', contactId)
        .eq('user_id', userId)
        /*
         * Everything unsettled, not just `pending` — a billed period is still
         * owed until its invoice is settled or voided, and scoping to `pending`
         * left it open on a cancelled plan. `paid` is never rewritten.
         */
        .not('status', 'in', '(paid,cancelled)')
        .select();

      if (error) throw error;

      const cancelledCount = data?.length || 0;
      logger.info({ planId, contactId, cancelled: cancelledCount }, 'Installments cancelled');
      return { data: cancelledCount, error: null };
    } catch (error) {
      logger.error({ err: error, planId, contactId, userId }, 'Failed to cancel installments');
      return { data: null, error: error as Error };
    }
  }

  /**
   * Get plan summary for a contact (total paid, remaining, etc.)
   */
  async getPlanSummaryForContact(
    planId: string,
    contactId: string,
    userId: string
  ): Promise<PaymentPlanRepositoryResult<{
    plan: PaymentPlan;
    totalInstallments: number;
    paidInstallments: number;
    pendingInstallments: number;
    overdueInstallments: number;
    totalPaid: number;
    totalRemaining: number;
    nextDueDate: string | null;
    /**
     * The currency both totals are in, or null when the instalments disagree.
     *
     * Added because the two sums below group by nothing: they reduce over
     * `amount` across every instalment, and `payment_plan_installments.currency`
     * is per row. No live plan mixes currencies today — verified — and
     * `payment_plans.supported_currencies` is an array, so nothing enforces
     * that it stays true.
     *
     * The totals are left as numbers because they are correct whenever there is
     * one currency, which is every plan that exists. `mixedCurrency` is how a
     * caller knows not to render them, and this result reaches an agent through
     * the `get_plan_summary` action, so it needs to be able to tell.
     */
    currency: string | null;
    mixedCurrency: boolean;
  }>> {
    try {
      const planResult = await this.findById(planId, userId);
      if (planResult.error || !planResult.data) {
        throw planResult.error || new Error('Plan not found');
      }

      const installmentsResult = await this.getInstallments(planId, userId, { contactId });
      if (installmentsResult.error || !installmentsResult.data) {
        throw installmentsResult.error || new Error('Failed to get installments');
      }

      const installments = installmentsResult.data;
      const today = new Date().toISOString().split('T')[0];

      const paidInstallments = installments.filter(i => i.status === 'paid');
      const pendingInstallments = installments.filter(i => i.status === 'pending');
      const overdueInstallments = pendingInstallments.filter(i => i.due_date < today);

      const totalPaid = paidInstallments.reduce((sum, i) => sum + i.amount, 0);
      const totalRemaining = pendingInstallments.reduce((sum, i) => sum + i.amount, 0);

      /* Three letters A-Z or it is not a currency; never assumed. */
      const currencies = new Set(
        installments
          .map(i => ((i as { currency?: string | null }).currency ?? '').trim().toUpperCase())
          .filter(code => /^[A-Z]{3}$/.test(code))
      );
      const mixedCurrency = currencies.size > 1;

      const nextDue = pendingInstallments
        .filter(i => i.due_date >= today)
        .sort((a, b) => a.due_date.localeCompare(b.due_date))[0];

      return {
        data: {
          plan: planResult.data,
          totalInstallments: installments.length,
          paidInstallments: paidInstallments.length,
          pendingInstallments: pendingInstallments.length,
          overdueInstallments: overdueInstallments.length,
          totalPaid,
          totalRemaining,
          nextDueDate: nextDue?.due_date || null,
          currency: currencies.size === 1 ? [...currencies][0] : null,
          mixedCurrency
        },
        error: null
      };
    } catch (error) {
      logger.error({ err: error, planId, contactId, userId }, 'Failed to get plan summary');
      return { data: null, error: error as Error };
    }
  }

  /**
   * The booking and client one period of a bound plan belongs to, or `null`.
   *
   * Keyed the way `markPeriodPaidFromStripe` finds the period it marks paid
   * (our plan row id and the period number), so it names the very period a
   * payment settles.
   *
   * WHY IT EXISTS: the period and the subscription are linked to the booking by
   * different writes, and Stripe's `invoice.paid` can land between them. Live
   * case 2026-12-07: the payment was recorded from a subscription with no
   * booking, 0.12s before the link landed, and showed on the Money page as an
   * order of its own.
   *
   * An ordinary scoped read: filtered by `user_id`, so another owner's period
   * is never found. The caller checks `user_id` on the row as well.
   * Ordered and limited so a duplicated period answers rather than throws.
   */
  async findPeriodLinks(
    userId: string,
    planSubscriptionId: string,
    installmentNumber: number
  ): Promise<PaymentPlanRepositoryResult<PlanPeriodLinks>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .select('user_id, booking_id, contact_id')
        .eq('user_id', userId)
        .eq('subscription_id', planSubscriptionId)
        .eq('installment_number', installmentNumber)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle<PlanPeriodLinks>();

      if (error) throw error;
      return { data: data ?? null, error: null };
    } catch (error) {
      logger.error(
        { err: error, planSubscriptionId, installmentNumber },
        'Could not read the booking of a plan period'
      );
      return { data: null, error: error as Error };
    }
  }

  /**
   * The periods of one card plan that no bill names yet, lowest number first.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * WHY IT EXISTS: Stripe raises a card plan's later bills itself, and
   * `mirrorPlanBill` wrote the local row without saying which period it was
   * for. The period stayed `pending` with no `invoice_id`, and when the
   * subscription later ended the dated-stage billing saw an unbilled period on
   * a plan that could no longer charge and raised a SECOND invoice for it.
   * Live case 2026-11-25/26 (test mode): five bookings on one account.
   *
   * `pending` only. A `billed` period with no `invoice_id` is a `billStage`
   * claim still in flight, and joining a bill to it would race the invoice that
   * claim is about to write.
   * ───────────────────────────────────────────────────────────────────────────
   *
   * An ordinary scoped read: `user_id` and our own plan row's id.
   */
  async findUnbilledPeriodsOfSubscription(
    userId: string,
    planSubscriptionId: string
  ): Promise<PaymentPlanRepositoryResult<UnbilledPlanPeriod[]>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .select('id, user_id, installment_number')
        .eq('user_id', userId)
        .eq('subscription_id', planSubscriptionId)
        .eq('status', 'pending')
        .is('invoice_id', null)
        .order('installment_number', { ascending: true });

      if (error) throw error;
      return { data: (data ?? []) as UnbilledPlanPeriod[], error: null };
    } catch (error) {
      logger.error(
        { err: error, planSubscriptionId },
        'Could not read the unbilled periods of a plan'
      );
      return { data: null, error: error as Error };
    }
  }

  /**
   * Join one period to a bill that already exists, and mark it `billed`.
   *
   * CONDITIONAL, so it can never clobber: only while the period names no bill
   * and is still in `expectStatus`. `pending` is the mirror's case (a period
   * nothing has touched); `billed` is `billStage`'s, whose own claim has just
   * moved the row and is holding it.
   *
   * `stripe_invoice_id` is deliberately NOT written. It is the dedupe key of
   * `recordPlanPeriodPaid`, and filling it here would make the payment of this
   * very bill read as already recorded, and be skipped.
   *
   * Scoped by `user_id`; the payload is built here, field by field.
   *
   * @returns `true` when this call joined the period, `false` when the row had
   *   already moved on (another writer got there first).
   */
  async linkPeriodToExistingBill(
    userId: string,
    periodId: string,
    invoiceId: string,
    expectStatus: 'pending' | 'billed'
  ): Promise<PaymentPlanRepositoryResult<boolean>> {
    try {
      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .update({ invoice_id: invoiceId, status: 'billed', updated_at: new Date().toISOString() })
        .eq('id', periodId)
        .eq('user_id', userId)
        .eq('status', expectStatus)
        .is('invoice_id', null)
        .select('id');

      if (error) throw error;
      return { data: (data?.length ?? 0) > 0, error: null };
    } catch (error) {
      logger.error(
        { err: error, periodId, invoiceId },
        'Could not join a plan period to its bill'
      );
      return { data: null, error: error as Error };
    }
  }

  /**
   * Of these invoices, the ones a period of this owner already names.
   *
   * Used to tell a bill that is already some period's from one still free to
   * be joined, so one bill is never claimed by two periods. Scoped by
   * `user_id`; an empty list asks nothing.
   */
  async findInvoiceIdsNamedByPeriods(
    userId: string,
    invoiceIds: string[]
  ): Promise<PaymentPlanRepositoryResult<string[]>> {
    if (invoiceIds.length === 0) return { data: [], error: null };

    try {
      const { data, error } = await this.supabase
        .from('payment_plan_installments')
        .select('invoice_id')
        .eq('user_id', userId)
        .in('invoice_id', invoiceIds);

      if (error) throw error;
      return {
        data: (data ?? [])
          .map((row: { invoice_id: string | null }) => row.invoice_id)
          .filter((id): id is string => Boolean(id)),
        error: null,
      };
    } catch (error) {
      logger.error({ err: error }, 'Could not read which bills the plan periods already name');
      return { data: null, error: error as Error };
    }
  }

  // Stripe webhook: keyed by Stripe ids or rows the route has already proved owned (⟨unscoped-by-design⟩)
  //
  // Moved out of `app/api/stripe/webhook/route.ts` (`recordPlanPeriodPaid`) and
  // `lib/payments/bindPlanSubscription.ts` with no behaviour change (CF-5 PR 4,
  // CLAUDE.md rule 1). Each method issues exactly the query the caller issued
  // inline: same table, operation, columns, filters in order, payload and its
  // key order, terminal. The webhook harness records the full chain; the bind
  // unit tests record bind's.
  //
  // No `user_id` filter, as an exception to rule 4, bounded per
  // docs/REPOSITORY_STRATEGY.md ("unscoped by design"): each doc names the owner
  // check it relies on instead. A unit test asserts none adds one.
  //
  // Errors: supabase-js's own result, with no try/catch and no logging, unlike
  // the methods above. The callers log every error they act on; a catch here
  // would turn a thrown query into a quiet miss where the webhook used to fail
  // with 500 and let Stripe retry.

  /**
   * ⟨unscoped-by-design⟩ The period already recorded for a Stripe invoice, or
   * `null`. It is what makes a redelivered `invoice.paid` safe (the unique index
   * on `stripe_invoice_id` backs it).
   *
   * Owner check relied on: the key is the invoice id of a signature-verified
   * event, and the route proved the plan owned (`accountOwns`) before this read.
   */
  async findInstallmentIdByStripeInvoiceId(
    stripeInvoiceId: string
  ): Promise<WebhookInstallmentResult<{ id: string }>> {
    const { data, error } = await this.supabase
      .from('payment_plan_installments')
      .select('id')
      .eq('stripe_invoice_id', stripeInvoiceId)
      .maybeSingle<{ id: string }>();
    return { data, error };
  }

  /**
   * ⟨unscoped-by-design⟩ Marks the projected period Stripe just collected as
   * paid, with the same six fields `markInstallmentPaid` writes on the owner
   * path plus Stripe's invoice id. Found by plan and period number.
   *
   * Owner check relied on: `planSubscriptionId` is the id of the plan row the
   * route proved owned (`accountOwns`); the transaction id is the payment row
   * it recorded for that plan a moment earlier.
   */
  async markPeriodPaidFromStripe(
    planSubscriptionId: string,
    installmentNumber: number,
    payment: WebhookPeriodPayment
  ): Promise<WebhookInstallmentResult<null>> {
    const { error } = await this.supabase
      .from('payment_plan_installments')
      .update({
        status: 'paid',
        paid_at: new Date().toISOString(),
        stripe_invoice_id: payment.stripeInvoiceId,
        payment_method: 'card',
        processor_type: 'stripe',
        transaction_id: payment.transactionId,
        next_retry_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('subscription_id', planSubscriptionId)
      .eq('installment_number', installmentNumber);
    return { data: null, error };
  }

  /**
   * ⟨unscoped-by-design⟩ The plan's next `pending` period (lowest number), or
   * `null`: when the next charge falls due and how much it is.
   *
   * Owner check relied on: `planSubscriptionId` is the id of the plan row the
   * route proved owned (`accountOwns`).
   */
  async findNextPendingPeriod(planSubscriptionId: string): Promise<WebhookInstallmentResult<WebhookNextPeriod>> {
    const { data, error } = await this.supabase
      .from('payment_plan_installments')
      .select('due_date, amount')
      .eq('subscription_id', planSubscriptionId)
      .eq('status', 'pending')
      .order('installment_number')
      .limit(1)
      .maybeSingle<WebhookNextPeriod>();
    return { data, error };
  }

  /**
   * ⟨unscoped-by-design⟩ How many periods a bound plan already has (a head-only
   * count; no row is read). `bindPlanSubscription` uses it to tell a finished
   * bind from one whose projection never landed.
   *
   * Owner check relied on: `planSubscriptionId` is our own plan row's id, found
   * by the Stripe subscription id the caller handed to bind after proving the
   * sending account owns `ownerId`. Only a number comes back.
   */
  async countProjectedPeriods(planSubscriptionId: string): Promise<ProjectedPeriodCountResult> {
    const { count, error } = await this.supabase
      .from('payment_plan_installments')
      .select('id', { count: 'exact', head: true })
      .eq('subscription_id', planSubscriptionId);
    return { count, error };
  }

  /**
   * ⟨unscoped-by-design⟩ Writes the projected periods of a plan
   * `bindPlanSubscription` has just bounded, in one statement, as built by the
   * caller; nothing is added, reordered or read back.
   *
   * Owner check relied on: every row carries `user_id: ownerId`, which bind's
   * caller proved owns the sending account; its booking and plan ids were vetted
   * against that owner (`vetLinkId`, Fix-1b) before the rows were built.
   */
  async insertProjectedPeriods(rows: NewProjectedPeriodRow[]): Promise<WebhookInstallmentResult<null>> {
    const { error } = await this.supabase.from('payment_plan_installments').insert(rows);
    return { data: null, error };
  }

  // Stripe webhook and plan binding: owner-scoped (CF-5 PR 4)
  //
  // The same moves as the section above, for the two queries that already
  // carried a `user_id` filter inline. They keep it, in the same place. Same
  // error handling: no try/catch, no logging.


  /**
   * Hand periods that already exist to the subscription
   * that has just been bounded, instead of writing a second set.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * WHY ADOPTION AND NOT A SECOND INSERT
   *
   * Two components write a plan's periods, and until now never for the same
   * booking:
   *
   *   createInstallmentsForBooking  the OWNER's path. Writes the schedule at
   *                                 booking time with `subscription_id` NULL,
   *                                 because that path has no Stripe
   *                                 subscription — see `createBookingPaymentPlan`.
   *   insertProjectedPeriods        the WEBSITE's path, via `bindPlanSubscription`.
   *                                 Writes them when the subscription binds.
   *
   * A booking that goes down both — which is what an owner-created CARD plan
   * now does — would get its schedule written twice: two period 1s, two period
   * 2s, and a plan that reads as double the money it sold. Measured on four
   * live website bookings, each has exactly N rows and every one carries a
   * `subscription_id`, which is how we know the two have never collided yet.
   *
   * The alternative was to stop the owner path writing periods and let binding
   * write them. That was rejected: a client who never pays would then leave the
   * booking with NO schedule at all, where today it is visible from the moment
   * the owner creates it.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * ONLY WHAT IS UNCLAIMED
   *
   * `.is('subscription_id', null)` is the guard that makes this safe to call
   * twice: a period already belonging to a subscription is never moved to
   * another one. Scoped to the BOOKING, which is the sale — `payment_plan_id`
   * names the service's plan offer and is shared by every sale made under it,
   * so scoping by plan alone would adopt another client's periods.
   *
   * OWNER-SCOPED, which is why it sits below the marker rather than above it:
   * it filters `user_id` itself. The caller also vetted the booking against
   * that owner (`vetLinkId`, Fix-1b) before binding, so this is the second of
   * two checks, not the only one.
   */
  async adoptPeriodsIntoSubscription(
    userId: string,
    bookingId: string,
    planSubscriptionId: string
  ): Promise<WebhookInstallmentResult<{ adopted: number }>> {
    const { data, error } = await this.supabase
      .from('payment_plan_installments')
      .update({ subscription_id: planSubscriptionId })
      .eq('user_id', userId)
      .eq('booking_id', bookingId)
      .is('subscription_id', null)
      .select('id');
    return { data: { adopted: data?.length ?? 0 }, error };
  }

  /**
   * Stripe ended a plan that was not complete: its unsettled periods stop
   * counting as owed. Scoped to the plan's owner (proved by `accountOwns`).
   *
   * `subscriptionId` is compared with `payment_plan_installments.subscription_id`,
   * which is our plan row's UUID: pass `plan.id`, never Stripe's `sub_…` id.
   * The webhook passed the Stripe id until money fix A-F3 (F-3), so this
   * matched no row; it now passes `plan.id`, and only when Stripe says the
   * owner cancelled early (`lib/payments/planEndedAtStripe.ts`). Same write as
   * `cancelPlan`'s `closeLocally`.
   */
  async cancelOpenPeriodsForEndedPlan(userId: string, subscriptionId: string): Promise<WebhookInstallmentResult<null>> {
    const { error } = await this.supabase
      .from('payment_plan_installments')
      .update({ status: 'cancelled', next_retry_at: null, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('subscription_id', subscriptionId)
      .not('status', 'in', '(paid,cancelled)');
    return { data: null, error };
  }

  /**
   * The owner's oldest active `payment_plans` row for a service, or `null`.
   * `bindPlanSubscription`'s fallback when the sale carried no (owned) plan id,
   * matching how the public pages pick a plan.
   */
  async findOldestActivePlanIdForService(
    userId: string,
    serviceId: string
  ): Promise<WebhookInstallmentResult<{ id: string }>> {
    const { data, error } = await this.supabase
      .from('payment_plans')
      .select('id')
      .eq('user_id', userId)
      .eq('service_id', serviceId)
      .eq('is_active', true)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle<{ id: string }>();
    return { data, error };
  }

  // ==================== HELPER METHODS ====================

  /**
   * Add frequency interval to a date
   */
  private addFrequencyToDate(date: Date, frequency: InstallmentFrequency): Date {
    const newDate = new Date(date);

    switch (frequency) {
      case 'weekly':
        newDate.setDate(newDate.getDate() + 7);
        break;
      case 'biweekly':
        newDate.setDate(newDate.getDate() + 14);
        break;
      case 'monthly':
        newDate.setMonth(newDate.getMonth() + 1);
        break;
    }

    return newDate;
  }
}

// Singleton export
import { supabaseServer } from '@/lib/supabaseServer';
export const paymentPlanRepository = new PaymentPlanRepository(supabaseServer);
