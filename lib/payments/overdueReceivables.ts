/**
 * One declaration of "an overdue receivable", for every surface that names one.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO DEFINITIONS, ONE METRIC KEY
 *
 * `cashflow.ar_overdue_usd` was written by two places that disagreed about
 * which invoices are overdue:
 *
 *   CashArOverdueDetector   statuses pending|sent|overdue, `due_date` more than
 *                           7 days past. This is the figure on the owner's card.
 *   MetricsComputeService   status `overdue` only, ANY due date. This is the
 *                           series the outcome loop re-reads to decide whether
 *                           her action helped.
 *
 * On a live account that is 2 invoices and 222.04 on one definition against 4
 * invoices and 514.04 on the other — two of them one and three days late, so
 * overdue by the stored flag and not yet overdue by the clock. The owner is
 * shown one number and judged against the other, under one key.
 *
 * The date wins over the flag, and not only because `notDueIsNotLate.test.ts`
 * already calls the detector's selection right: `status = 'overdue'` is a flag
 * something has to maintain (`markOverdueInvoices`), so an invoice still marked
 * `sent` sixty days past its due date is genuinely overdue and invisible to a
 * flag read.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MONEY THAT HAS ALREADY MOVED IS NOT OWED
 *
 * `markOverdueInvoices` carries a long note about exactly this: `status` is a
 * projection, an invoice can be paid or paid-and-refunded while its status
 * still reads `sent`, and a client was emailed asking for money they had
 * already paid. That note guards the WRITE path. The READ path
 * (`getOverdueInvoices`) has no such filter, so the same already-settled
 * invoice could be counted, totalled and named on the card. Nothing live
 * violates it today; the guard belongs here before one does.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO FIGURE CROSSES A CURRENCY (INV-8)
 *
 * The platform holds no exchange rate, by policy (CLAUDE.md § Currency &
 * Timezone). So the count is reported whatever the currencies, the total only
 * where one currency makes it honest, and the split always travels with it.
 *
 * @module lib/payments/overdueReceivables
 */

import { normaliseCurrencyCode } from '@/lib/business-os/finance/currencyGroups';

/** Past due by this much before anything calls it overdue. */
export const OVERDUE_AFTER_DAYS = 7;

/**
 * The statuses that still owe money.
 *
 * `overdue` is included and is not sufficient: see the header on why the flag
 * cannot be the selector.
 */
export const UNPAID_INVOICE_STATUSES = ['pending', 'sent', 'overdue'] as const;

/** Where an unreadable currency code is bucketed, never merged with a real one. */
export const UNKNOWN_CURRENCY = 'UNKNOWN';

/**
 * When this definition changed, so a reading taken before it is never compared
 * with one taken after. Consumed by `outcome/definitionChanges.ts`.
 */
export const OVERDUE_DEFINITION_CHANGED_AT = '2026-12-05T00:00:00.000Z';

/** Only the fields this module reads. Every caller's row has more. */
export interface OverdueInvoiceRow {
  amount?: number | string | null;
  currency?: string | null;
  paid_at?: string | null;
  refunded_at?: string | null;
  refund_status?: string | null;
}

/** The split, and the total where there is an honest one. */
export interface OverdueTotals<T> {
  /** The rows that count: money not yet moved, amount readable and positive. */
  counted: T[];
  /** Every currency owed, each with its own total. Always present. */
  byCurrency: Array<{ currency: string; amount: number }>;
  /** The one currency owed, or null where several are. */
  singleCurrency: string | null;
  /**
   * The total, or null where more than one currency is owed — never a sum
   * across currencies and never a zero standing in for one (INV-1).
   */
  total: number | null;
  /**
   * The largest single-currency total, which is always a real debt in a real
   * currency. Severity is graded on this so a business owed a great deal in two
   * currencies does not rank below one owed a little in one.
   */
  largest: number;
}

/**
 * The selector both callers pass to `getOverdueInvoices`.
 *
 * `now` is taken rather than read, so a test and a dry run can both pin it.
 */
export function overdueSelector(now: Date): {
  statuses: string[];
  asOfDate: string;
  minAmount: number;
} {
  const cutoff = new Date(now.getTime() - OVERDUE_AFTER_DAYS * 86_400_000);

  return {
    statuses: [...UNPAID_INVOICE_STATUSES],
    asOfDate: cutoff.toISOString(),
    minAmount: 0,
  };
}

/**
 * Whether this invoice's money is still outstanding.
 *
 * `refund_status` is `NOT NULL DEFAULT 'none'` (20260828d), so anything else is
 * a refund in some state and the debt is no longer simply owed.
 */
export function moneyHasNotMoved(row: OverdueInvoiceRow): boolean {
  if (row.paid_at) return false;
  if (row.refunded_at) return false;

  const refundStatus = typeof row.refund_status === 'string' ? row.refund_status.trim() : '';
  if (refundStatus && refundStatus !== 'none') return false;

  return true;
}

/**
 * The counted rows and what they add up to, per currency.
 *
 * An empty `counted` means there is nothing to report — which is a measured
 * zero for a metric and silence for a detector, and the two callers decide
 * that for themselves.
 */
export function totalOverdue<T extends OverdueInvoiceRow>(rows: readonly T[]): OverdueTotals<T> {
  const counted: T[] = [];
  const byCurrency = new Map<string, number>();

  for (const row of rows) {
    if (!moneyHasNotMoved(row)) continue;

    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    /* An unreadable code is its own bucket; it must not join a real one. */
    const key = normaliseCurrencyCode(row.currency) ?? UNKNOWN_CURRENCY;

    counted.push(row);
    byCurrency.set(key, (byCurrency.get(key) ?? 0) + amount);
  }

  const currencies = [...byCurrency.keys()];
  const singleCurrency = currencies.length === 1 ? currencies[0] : null;

  return {
    counted,
    byCurrency: currencies.map(currency => ({
      currency,
      amount: Math.round((byCurrency.get(currency) ?? 0) * 100) / 100,
    })),
    singleCurrency,
    total: singleCurrency ? Math.round((byCurrency.get(singleCurrency) ?? 0) * 100) / 100 : null,
    largest: currencies.length > 0 ? Math.max(...byCurrency.values()) : 0,
  };
}
