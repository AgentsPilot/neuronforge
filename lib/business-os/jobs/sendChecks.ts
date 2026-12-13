/**
 * The two A3 rule checks, as pure reasoning (Learning Loop Phase A slice 8,
 * A3-R4 to A3-R7, OQ-5, OQ-6, SA ruling W-Q13).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PURE AND CLIENT-SAFE: no repository, no LLM, no plugin name. The facts are
 * read by `sendCheckFacts.ts` (server) and handed in; this module only decides.
 *
 * CHECK 1, UNUSUAL AMOUNT (A3-R4, W-Q13, OQ-6, owner decision 2026-12-08).
 * The message's amount (an invoice's outstanding balance, a quote's total) is
 * compared with the MEDIAN of what this business was PAID in the last 12
 * months, in THE SAME CURRENCY ONLY: paid invoices AND succeeded booking or
 * checkout payments, a payment that settled a counted invoice counted once
 * (`combinePaidHistory`). Amounts in other currencies are never converted,
 * summed or compared (CLAUDE.md, currency): a USD history says nothing about a
 * EUR reminder, so a EUR reminder with only USD history has no history at all.
 *   - fewer than 5 paid invoices or payments in that currency
 *                                                   → hold `not_enough_history`
 *     (OQ-6, owner: holds every automatic money chaser until the history exists)
 *   - amount above 2x the median                    → hold `amount_over_normal`
 *
 * EVERY AMOUNT THE MESSAGE ASKS FOR (SA CR8-1). The collection agent's
 * statement names up to 10 invoices. Each named amount is checked on its own
 * against the median of ITS OWN currency, and the message holds if any one
 * trips. Amounts are never summed, not even within one currency: the rule is
 * "an unusual invoice", and no cross-currency figure ever exists.
 *
 * CHECK 2, NEVER PAID (A3-R6, OQ-5). The client has no succeeded payment and
 * no paid invoice with this business → hold `never_paid`. Money jobs only: the
 * first lead reply is never checked (every new lead has never paid).
 *
 * A CHECK THAT CANNOT READ ITS FACTS HOLDS (`check_unreadable`). No amount, no
 * currency, a failed read, or no client on the message to ask about (SA
 * CR8-2: "never paid" would be a claim about a client nobody looked up): the
 * send waits for the owner rather than going out unchecked. Silence never
 * means yes (D-4).
 *
 * Both checks always run, so a send that trips both is ONE hold with both
 * reasons (A3 acceptance), and the inputs stored on the decision (A3-R8) are
 * complete whichever one tripped.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/sendChecks
 */

/** Check 1 trips above this multiple of the usual amount (A3-R4, owner decision). */
export const AMOUNT_OVER_NORMAL_FACTOR = 2;

/** Below this many paid invoices or payments in a currency there is no "usual" yet (OQ-6). */
export const MIN_PAID_INVOICES = 5;

/** How far back the usual amount looks (SA ruling W-Q13). */
export const PAID_HISTORY_MONTHS = 12;

/** The reasons these checks can hold a send for. Each has `held.reason.<code>` copy in en/he/es. */
export const SEND_CHECK_REASONS = ['amount_over_normal', 'not_enough_history', 'never_paid', 'check_unreadable'] as const;
export type SendCheckReason = (typeof SEND_CHECK_REASONS)[number];

/**
 * A reminder for a duplicate bill on a booking already paid on another,
 * identical invoice (money audit #11). Decided from reads in
 * `sendCheckFacts.ts`, not by the pure checks above; `held.reason.<code>`
 * copy in en/he/es like the rest.
 */
export const BOOKING_PAID_ON_ANOTHER_INVOICE = 'booking_paid_on_another_invoice';

/** One paid invoice or payment in the history, as the reads return it. */
export interface PaidInvoiceAmount {
  amount: number;
  currency: string | null;
}

/**
 * The history the median is taken over (owner decision 2026-12-08): every
 * paid invoice, plus every succeeded payment EXCEPT one that settled an invoice
 * already in the list, so a booking paid through its invoice is one sale, not
 * two. A payment linked to an invoice that is not in the list (paid outside the
 * window, or not marked paid) is the only record of that sale and counts.
 */
export function combinePaidHistory(
  invoices: ReadonlyArray<{ id: string; amount: number; currency: string | null }>,
  payments: ReadonlyArray<{ amount: number; currency: string | null; invoice_id: string | null }>
): PaidInvoiceAmount[] {
  const counted = new Set(invoices.map(invoice => invoice.id));
  return [
    ...invoices.map(invoice => ({ amount: invoice.amount, currency: invoice.currency })),
    ...payments
      .filter(payment => !payment.invoice_id || !counted.has(payment.invoice_id))
      .map(payment => ({ amount: payment.amount, currency: payment.currency })),
  ];
}

/** One amount the message asks for, in its own currency. */
export interface NamedAmount {
  amount: number | null | undefined;
  currency: string | null | undefined;
}

/** What the checks reason over. `'unreadable'` is a read that failed. */
export interface MoneyCheckFacts {
  /** The message's amount: an invoice's outstanding balance, a quote's total. */
  amount: number | null | undefined;
  currency: string | null | undefined;
  /**
   * Every amount the message names, the anchor first (a statement names up to
   * 10 invoices, CR8-1). Absent or empty: the one `amount` / `currency`.
   */
  amounts?: readonly NamedAmount[] | null;
  /** Paid invoices and payments of the last 12 months (`combinePaidHistory`). Filtered to each amount's own currency HERE as well as in the read. */
  paidInvoices: PaidInvoiceAmount[] | 'unreadable';
  /** Has this client ever paid this business? `null`: there is no client to ask about. */
  paidBefore: boolean | null | 'unreadable';
}

/** Stored on the decision (A3-R8), so Phase C can be calibrated from what the gate saw. */
export interface MoneyCheckInputs {
  /**
   * The amount the card shows beside the usual one: of the amounts that tripped
   * check 1, the furthest above its own currency's median (a ratio, so no two
   * currencies are ever compared); the anchor when none tripped.
   */
  amount: number | null;
  currency: string | null;
  /** How many amounts the message names (1, or the statement's invoices). */
  invoices_named: number;
  /** The usual amount in `currency`, or null when there is not enough history. */
  median: number | null;
  /** Paid invoices and payments in `currency` the median was taken over. Null when the history could not be read. */
  sample_size: number | null;
  /** True, false, or null when it could not be told. */
  paid_before: boolean | null;
}

export interface MoneyCheckResult {
  reasons: SendCheckReason[];
  inputs: MoneyCheckInputs;
}

/** An ISO 4217 code, upper case, or null for anything that is not one. */
export function normalCurrency(currency: string | null | undefined): string | null {
  if (typeof currency !== 'string') return null;
  const code = currency.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

/** The median of the finite values, or null for none. */
export function median(values: readonly number[]): number | null {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The amounts paid in exactly this currency. Never another currency's, converted or not. */
export function amountsInCurrency(paid: readonly PaidInvoiceAmount[], currency: string): number[] {
  return paid
    .filter(row => normalCurrency(row.currency) === currency)
    .map(row => Number(row.amount))
    .filter(amount => Number.isFinite(amount));
}

/** The start of the history window, `PAID_HISTORY_MONTHS` before `now`. */
export function historySince(now: Date): Date {
  const since = new Date(now.getTime());
  since.setUTCMonth(since.getUTCMonth() - PAID_HISTORY_MONTHS);
  return since;
}

/** Check 1 for one amount: its reason, if any, and what it was compared with. */
function checkOneAmount(
  item: NamedAmount,
  paidInvoices: MoneyCheckFacts['paidInvoices']
): { reason: SendCheckReason | null; amount: number | null; currency: string | null; usual: number | null; sampleSize: number | null } {
  const amount = typeof item.amount === 'number' && Number.isFinite(item.amount) ? item.amount : null;
  const currency = normalCurrency(item.currency);
  let usual: number | null = null;
  let sampleSize: number | null = null;
  if (paidInvoices !== 'unreadable' && currency) {
    const sample = amountsInCurrency(paidInvoices, currency);
    sampleSize = sample.length;
    if (sample.length >= MIN_PAID_INVOICES) usual = median(sample);
  }

  let reason: SendCheckReason | null = null;
  if (amount === null || currency === null || paidInvoices === 'unreadable') reason = 'check_unreadable';
  else if (usual === null) reason = 'not_enough_history';
  else if (amount > AMOUNT_OVER_NORMAL_FACTOR * usual) reason = 'amount_over_normal';
  return { reason, amount, currency, usual, sampleSize };
}

/** The order check 1's reasons are reported in, whichever amount tripped them. */
const CHECK_ONE_ORDER: readonly SendCheckReason[] = ['amount_over_normal', 'not_enough_history', 'check_unreadable'];

/** Both checks, both always run. Reasons in a fixed order, each once. */
export function evaluateMoneyChecks(facts: MoneyCheckFacts): MoneyCheckResult {
  const named: readonly NamedAmount[] =
    facts.amounts && facts.amounts.length > 0 ? facts.amounts : [{ amount: facts.amount, currency: facts.currency }];

  /* Check 1, per amount, each against its own currency. Never summed. */
  const results = named.map(item => checkOneAmount(item, facts.paidInvoices));
  const found = new Set(results.map(result => result.reason).filter((r): r is SendCheckReason => r !== null));
  const reasons: SendCheckReason[] = CHECK_ONE_ORDER.filter(reason => found.has(reason));

  /* The figure the card shows: the tripped amount furthest above its own usual, else the anchor. */
  const tripped = results.filter(result => result.reason === 'amount_over_normal');
  const shown =
    tripped.length > 0
      ? tripped.reduce((best, next) =>
          (next.amount as number) / (next.usual as number) > (best.amount as number) / (best.usual as number) ? next : best
        )
      : results[0];

  /* Check 2: the client has paid this business before. */
  const paidBefore = facts.paidBefore === 'unreadable' ? null : facts.paidBefore;
  if (facts.paidBefore === 'unreadable' || facts.paidBefore === null) {
    /* A failed read, or no client on the message (CR8-2): it could not be told. */
    if (!reasons.includes('check_unreadable')) reasons.push('check_unreadable');
  } else if (facts.paidBefore === false) {
    reasons.push('never_paid');
  }

  return {
    reasons,
    inputs: {
      amount: shown.amount,
      currency: shown.currency,
      invoices_named: named.length,
      median: shown.usual,
      sample_size: shown.sampleSize,
      paid_before: paidBefore,
    },
  };
}
