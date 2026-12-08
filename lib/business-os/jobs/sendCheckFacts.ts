/**
 * The facts the A3 money checks reason over, read through repositories
 * (Learning Loop Phase A slice 8, A3-R4, A3-R6, A3-R7).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SERVER ONLY. User-scoped reads per checked send:
 *   - per currency the message names (a statement may name several, CR8-1):
 *     the paid invoices AND the succeeded payments of the last 12 months in
 *     THAT currency (`PaymentInvoiceRepository.listPaidAmounts`,
 *     `PaymentTransactionRepository.listSucceededAmounts`, owner decision
 *     2026-12-08), combined so a payment that settled a counted invoice is
 *     counted once (`combinePaidHistory`). Never another currency's.
 *   - whether the client has paid before (`hasPaidBefore`).
 *
 * A read that fails is answered `'unreadable'`, logged with its error, and
 * never thrown: the pure check turns it into a hold (`check_unreadable`), so
 * the send waits for the owner instead of going out unchecked or being lost.
 *
 * `userId` is the processed row's, handed in by the gate (SR-12); `contactId`
 * comes from the send function's own user-scoped read. Nothing here takes an
 * id from a payload.
 *
 * Its own module so a test stubs these reads with one `jest.mock` and no test
 * reaches the network (G8).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/sendCheckFacts
 */

import { createLogger } from '@/lib/logger';
import { paymentInvoiceRepository, paymentTransactionRepository } from '@/lib/repositories/PaymentRepository';
import { combinePaidHistory, historySince, normalCurrency, type MoneyCheckFacts, type PaidInvoiceAmount } from './sendChecks';

const logger = createLogger({ module: 'BusinessOS', service: 'SendCheckFacts' });

export interface MoneyCheckRead {
  userId: string;
  contactId: string | null;
  /** Every currency the message names; each is read on its own. Missing ones are skipped (the check holds on them). */
  currencies: ReadonlyArray<string | null | undefined>;
  now?: Date;
}

/** One currency's history: its paid invoices and its succeeded payments, counted once. */
async function historyIn(userId: string, currency: string, since: Date): Promise<PaidInvoiceAmount[] | 'unreadable'> {
  const [invoices, payments] = await Promise.all([
    paymentInvoiceRepository.listPaidAmounts(userId, currency, since),
    paymentTransactionRepository.listSucceededAmounts(userId, currency, since),
  ]);
  if (invoices.error || !invoices.data || payments.error || !payments.data) {
    logger.error(
      { err: invoices.error ?? payments.error, userId, currency },
      'Paid history unreadable; the send is held'
    );
    return 'unreadable';
  }
  return combinePaidHistory(invoices.data, payments.data);
}

/** The reads, in parallel. Never throws. */
export async function loadMoneyCheckFacts(
  read: MoneyCheckRead
): Promise<Pick<MoneyCheckFacts, 'paidInvoices' | 'paidBefore'>> {
  const { userId, contactId } = read;
  const currencies = [
    ...new Set(read.currencies.map(normalCurrency).filter((code): code is string => code !== null)),
  ];
  const since = historySince(read.now ?? new Date());

  const [histories, paid] = await Promise.all([
    /* No currency at all: nothing to compare with, and the check holds on the missing currency itself. */
    Promise.all(currencies.map(currency => historyIn(userId, currency, since))),
    /* No client: it cannot be told, and the check holds (CR8-2). */
    contactId ? paymentInvoiceRepository.hasPaidBefore(userId, contactId) : Promise.resolve(null),
  ]);

  /* One unreadable currency makes the whole history unreadable: the send holds, it never half-checks. */
  const paidInvoices: MoneyCheckFacts['paidInvoices'] = histories.some(history => history === 'unreadable')
    ? 'unreadable'
    : (histories as PaidInvoiceAmount[][]).flat();

  let paidBefore: MoneyCheckFacts['paidBefore'] = null;
  if (paid) {
    if (paid.error || paid.data === null) {
      logger.error({ err: paid.error, userId, contactId }, 'Paid-before unreadable; the send is held');
      paidBefore = 'unreadable';
    } else {
      paidBefore = paid.data;
    }
  }

  return { paidInvoices, paidBefore };
}
