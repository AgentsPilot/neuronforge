/**
 * Revenue, net of refunds.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `refunded_amount` appeared ZERO times in the stats route, and the two ways a
 * refund shows up broke the number in opposite directions:
 *
 *   · a PARTIAL refund leaves `status = 'succeeded'`, so the whole original
 *     amount went on counting as revenue;
 *   · a FULL refund flips `status` to 'refunded', and the query filtered on
 *     'succeeded' — so the sale VANISHED from every breakdown, as though the
 *     business had never made it.
 *
 * Widening the filter and subtracting the refund are therefore a single change:
 * either alone makes the figure worse than it is now.
 *
 * The rules live here, apart from the 1,500-line stats route, because they are
 * the arithmetic behind a number the owner reports to other people — and the
 * only part of that route worth testing on its own.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/payments/revenueMath
 */

export interface RevenueRow {
  amount: number | string | null;
  refunded_amount?: number | string | null;
  currency?: string | null;
  /** What the processor kept. NULL when not yet known — never assume zero. */
  processor_fee?: number | string | null;
}

const cents = (value: number) => Math.round(value * 100) / 100;

/** Everything collected, before anything went back. */
export function grossRevenue(rows: RevenueRow[]): number {
  return cents(rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0));
}

/**
 * What the business kept, per sale.
 *
 * Floored at zero per row rather than in aggregate: an over-refund on one sale
 * is a data problem with that sale, and letting it eat another sale's revenue
 * would hide it inside a number that merely looks low.
 */
export function netRevenue(rows: RevenueRow[]): number {
  return cents(
    rows.reduce(
      (sum, row) => sum + Math.max(0, (Number(row.amount) || 0) - (Number(row.refunded_amount) || 0)),
      0
    )
  );
}

export interface CurrencyRevenue {
  currency: string;
  gross: number;
  refunds: number;
  net: number;
}

/**
 * The same figures, kept apart by currency.
 *
 * A business billing in more than one currency has no single revenue number,
 * and subtracting a ¥ refund from a £ total is arithmetic nobody asked for.
 */
export function revenueByCurrency(rows: RevenueRow[]): CurrencyRevenue[] {
  const totals: Record<string, { gross: number; refunds: number; net: number }> = {};

  for (const row of rows) {
    const currency = (row.currency || 'unknown').toUpperCase();
    const bucket = (totals[currency] ??= { gross: 0, refunds: 0, net: 0 });
    const gross = Number(row.amount) || 0;
    const refunds = Number(row.refunded_amount) || 0;

    bucket.gross += gross;
    bucket.refunds += refunds;
    bucket.net += Math.max(0, gross - refunds);
  }

  return Object.entries(totals)
    .map(([currency, figures]) => ({
      currency,
      gross: cents(figures.gross),
      refunds: cents(figures.refunds),
      net: cents(figures.net),
    }))
    .sort((a, b) => b.net - a.net);
}

/**
 * What the processor kept, across a set of payments.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A REFUND COSTS MONEY
 *
 * Stripe does not return the processing fee when a payment is refunded. Return
 * ₪200 to a client and the business is down roughly ₪6.30 with nothing to show
 * for it — but with no fee recorded, the sale and the refund cancel exactly and
 * the refund books as break-even. A business with many refunds looks flat while
 * it is genuinely losing money on every one.
 *
 * UNKNOWN IS NOT ZERO. A payment whose fee has not been fetched contributes
 * nothing to this total AND is counted in `unknown`, so a caller can say "fees
 * on 40 of 52 payments" rather than quietly under-reporting the other twelve.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function processorFees(rows: RevenueRow[]): {
  total: number;
  known: number;
  unknown: number;
} {
  let total = 0;
  let known = 0;
  let unknown = 0;

  for (const row of rows) {
    if (row.processor_fee === null || row.processor_fee === undefined) {
      unknown++;
      continue;
    }
    total += Number(row.processor_fee) || 0;
    known++;
  }

  return { total: cents(total), known, unknown };
}

/**
 * What the business actually kept: net of refunds AND of what the processor took.
 *
 * The figure a P&L wants, and the one no screen in this product could show —
 * every number here was what the CLIENT paid.
 */
export function trueNetRevenue(rows: RevenueRow[], refundsIssued = 0): number {
  return cents(grossRevenue(rows) - refundsIssued - processorFees(rows).total);
}

/**
 * Invoices that were paid WITHOUT a transaction row recording it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY BOTH SOURCES, AND WHY NEITHER ALONE
 *
 * Money arrives two ways. A card payment writes a `payment_transactions` row
 * carrying the invoice it settled. A bank transfer or cash the owner recorded
 * by hand marks the INVOICE paid and writes no transaction at all.
 *
 * Count transactions only and every hand-recorded payment disappears. Count
 * invoices only and every card payment is missing its fees and refunds. Count
 * both without this filter and a card-paid invoice is counted twice — once as
 * the transaction, once as the invoice it settled.
 *
 * So: all transactions, plus the invoices no transaction claims.
 *
 * Net, not gross, on the same reasoning as the rest of this module — an invoice
 * paid by transfer and later refunded is money that came in and went back out,
 * and only the difference was ever revenue.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ITS RELATIONSHIP TO THE STATS ROUTE, STATED PLAINLY
 *
 * `app/api/business-os/stats/route.ts` computes the same figure in two halves —
 * `paymentTransactionsRevenue30d + invoiceRevenue30d` — because it needs each
 * half separately for other fields. Those halves are NOT replaced by this: a
 * swap would move numbers already on an owner's dashboard to save a few lines.
 *
 * So this is a second expression of one rule, and that is exactly the shape
 * that drifts. `collectedAgreesWithTheStatsRoute` in the tests holds the two
 * together over the cases that distinguish them — a card payment counted once,
 * a hand-recorded payment counted at all, a refund netted off — so the weekly
 * note and the reports page cannot come to disagree about what a business
 * earned without something going red.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function collectedNotDoubleCounted(
  invoices: (RevenueRow & { id?: string | null })[],
  transactions: (RevenueRow & { invoice_id?: string | null })[]
): number {
  const settled = new Set(
    (transactions || []).map(t => t.invoice_id).filter((id): id is string => Boolean(id))
  );

  const unsettled = (invoices || []).filter(inv => !inv.id || !settled.has(inv.id));

  return cents(netRevenue(transactions || []) + netRevenue(unsettled));
}

/**
 * The currencies a set of rows is actually denominated in.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS AT ALL
 *
 * `grossRevenue` and `netRevenue` above take no currency parameter, by design:
 * their callers are expected to have narrowed to one currency first, the way
 * `cancellationCost` does with its `inCurrency` filter. Nothing enforced that,
 * and two callers never narrowed — so shekels were added to dollars and the
 * total was labelled with a single code.
 *
 * A caller that cannot narrow must be able to find out, and then refuse. That
 * is the established answer in this codebase rather than a novel one:
 * `MetricsComputeService` returns null for `cashflow.ar_overdue_usd` when the
 * rows span currencies, and `metrics/snapshots.ts` does the same for
 * `cashflow.ar_total`. A refusal is a fact; a converted figure would be a
 * guess, and this platform holds no rate it is allowed to guess with.
 *
 * UNREADABLE IS NOT A CURRENCY. A row whose code is absent or malformed is
 * counted in `unreadable` and kept out of `codes`, so a caller can say what it
 * could not read instead of folding it into a real currency or into USD.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function distinctCurrencies(rows: RevenueRow[]): {
  codes: string[];
  unreadable: number;
} {
  const codes = new Set<string>();
  let unreadable = 0;

  for (const row of rows || []) {
    const code = typeof row.currency === 'string' ? row.currency.trim().toUpperCase() : '';
    if (/^[A-Z]{3}$/.test(code)) codes.add(code);
    else unreadable++;
  }

  return { codes: Array.from(codes).sort(), unreadable };
}

/**
 * One revenue figure, or a refusal, depending on what the rows hold.
 *
 * The shape a caller wants when it has somewhere to print exactly one number
 * and no way to narrow the rows itself: a chat answer, a plugin result, a
 * prompt. `total` is null whenever it cannot be stated honestly, and
 * `currencies` says what was there instead, so the caller reports the refusal
 * rather than a figure nobody can act on.
 */
export interface SingleCurrencyRevenue {
  /** Net revenue, or null when the rows span more than one currency. */
  total: number | null;
  /** The currency `total` is in. Null when there is no single one. */
  currency: string | null;
  /** Every readable currency found, so a refusal can name them. */
  currencies: string[];
  /** Rows whose currency could not be read. Never folded into a code. */
  unreadable: number;
}

/**
 * Net revenue when, and only when, the rows are all in one currency.
 *
 * Rows with an unreadable currency do not make this refuse on their own — they
 * are reported in `unreadable` and excluded from the sum — because a single
 * malformed code should not deny the owner a figure the other rows can state.
 * More than one READABLE currency does refuse: there is no number to give.
 */
export function netRevenueInOneCurrency(rows: RevenueRow[]): SingleCurrencyRevenue {
  const { codes, unreadable } = distinctCurrencies(rows);

  if (codes.length !== 1) {
    return { total: null, currency: null, currencies: codes, unreadable };
  }

  const currency = codes[0];
  const inCurrency = (rows || []).filter(
    row => typeof row.currency === 'string' && row.currency.trim().toUpperCase() === currency
  );

  return { total: netRevenue(inCurrency), currency, currencies: codes, unreadable };
}
