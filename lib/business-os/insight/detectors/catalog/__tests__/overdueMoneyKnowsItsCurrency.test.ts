/**
 * The overdue card counts invoices in any currency, and totals only one.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DEFECT
 *
 * `CashArOverdueDetector` summed `amount` across every overdue invoice with no
 * regard for currency and stored the result under `cashflow.ar_overdue_usd`.
 * One live account bills in both ILS and USD (₪720 + $3,932.50 across 36
 * transactions), so a figure like that is shekels added to dollars wearing a
 * dollar label. The platform holds no exchange rate, by policy.
 *
 * `MetricsComputeService` already refuses this, under the SAME metric key, with
 * the reasoning recorded there — so the two disagreed about one question while
 * writing to one key.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE DETECTOR CANNOT SIMPLY REFUSE
 *
 * A metric returning null is a row not written. A DETECTOR returning null is a
 * finding the owner never sees, and "sixteen of your invoices are overdue" is
 * true whatever currencies they are in. So the count and the money are
 * separated: the count always fires, the money appears only where one currency
 * makes it honest, and the split is always carried.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { CashArOverdueDetector } from '../CashArOverdueDetector';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

type Invoice = { id: string; amount: number | string; currency: string | null };

const invoices = jest.fn<Promise<{ data: Invoice[] | null; error: unknown }>, []>();

jest.mock('@/lib/repositories/PaymentRepository', () => ({
  PaymentInvoiceRepository: class {
    getOverdueInvoices() {
      return invoices();
    }
  },
}));

/** A detector with cooldown and logging stubbed, so only the money is under test. */
function detector() {
  const d = new CashArOverdueDetector({} as never);
  (d as unknown as { isOnCooldown: () => Promise<boolean> }).isOnCooldown = async () => false;
  (d as unknown as { logDetection: () => void }).logDetection = () => {};
  return d;
}

const run = (rows: Invoice[]) => {
  invoices.mockResolvedValue({ data: rows, error: null });
  return detector().evaluate('u1');
};

describe('one currency', () => {
  it('reports the total and names the currency', async () => {
    const result = await run([
      { id: 'a', amount: 100, currency: 'ILS' },
      { id: 'b', amount: 250, currency: 'ILS' },
    ]);

    expect(result).not.toBeNull();
    expect(result!.estimatedImpactUsd).toBe(350);
    expect(result!.currentValue).toBe(350);
    expect(result!.processParameters?.currency).toBe('ILS');
  });
});

describe('more than one currency', () => {
  const mixed: Invoice[] = [
    { id: 'a', amount: 720, currency: 'ILS' },
    { id: 'b', amount: 3932.5, currency: 'USD' },
  ];

  it('still reports the finding, because the count is true either way', async () => {
    const result = await run(mixed);

    expect(result).not.toBeNull();
    expect(result!.affectedCount).toBe(2);
  });

  it('claims NO combined total', async () => {
    /* 720 + 3932.5 = 4652.5 is the number that must never appear. */
    const result = await run(mixed);

    expect(result!.estimatedImpactUsd).toBeUndefined();
    expect(result!.currentValue).not.toBe(4652.5);
  });

  it('leaves the currency unnamed rather than guessing one', async () => {
    const result = await run(mixed);

    expect(result!.processParameters?.currency).toBeUndefined();
  });

  it('carries the split, so nothing is lost by refusing to add it', async () => {
    const result = await run(mixed);
    const split = result!.processParameters?.owed_by_currency as Array<{
      currency: string;
      amount: number;
    }>;

    expect(split).toEqual(
      expect.arrayContaining([
        { currency: 'ILS', amount: 720 },
        { currency: 'USD', amount: 3932.5 },
      ])
    );
  });

  it('does not fall to the lowest severity just because no total exists', async () => {
    /*
     * Severity came from the money alone. With no money figure a
     * multi-currency account would have been graded on zero, so a business
     * owed a great deal in two currencies would have ranked below one owed a
     * little in one.
     */
    const result = await run(mixed);

    expect(result!.severity).not.toBe('low');
  });
});

describe('an unreadable currency code', () => {
  it('is bucketed on its own and never merged with a real one', async () => {
    const result = await run([
      { id: 'a', amount: 100, currency: 'ILS' },
      { id: 'b', amount: 50, currency: null },
    ]);

    const split = result!.processParameters?.owed_by_currency as Array<{
      currency: string;
      amount: number;
    }>;

    expect(split.find(s => s.currency === 'ILS')?.amount).toBe(100);
    expect(split.find(s => s.currency === 'ILS')?.amount).not.toBe(150);
    expect(result!.estimatedImpactUsd).toBeUndefined();
  });
});

describe('nothing to report', () => {
  it('is silent when every amount is unreadable or non-positive', async () => {
    expect(
      await run([
        { id: 'a', amount: 0, currency: 'ILS' },
        { id: 'b', amount: 'not a number', currency: 'ILS' },
      ])
    ).toBeNull();
  });

  it('is silent with no invoices at all', async () => {
    expect(await run([])).toBeNull();
  });
});
