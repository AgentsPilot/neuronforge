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

/*
 * The DENOMINATOR read, which the detector added so the card can say "16 of the
 * 24 invoices you are waiting on" — a share, on a card that has no baseline to
 * compare against and nearly never will.
 *
 * Stubbed separately from the overdue rows because the two answer different
 * questions and the test needs to fail them independently: a count that is
 * missing, or smaller than the overdue set, must produce NO denominator rather
 * than a wrong one.
 */
const unpaidCount = jest.fn<Promise<{ data: number | null; error: unknown }>, []>();

jest.mock('@/lib/repositories/PaymentRepository', () => ({
  PaymentInvoiceRepository: class {
    getOverdueInvoices() {
      return invoices();
    }
    count() {
      return unpaidCount();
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

const run = (rows: Invoice[], unpaid: number | null = 24) => {
  invoices.mockResolvedValue({ data: rows, error: null });
  unpaidCount.mockResolvedValue({ data: unpaid, error: null });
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

describe('the denominator, so the card can say where she stands', () => {
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * WHY A DENOMINATOR AT ALL
   *
   * `hasRealBaseline` is false on 142 of 145 live insights, measured
   * 2026-12-06, and on every account checked that day. There is no "up from"
   * to be had, so the population the finding was drawn from is the only honest
   * way to say how big it is: 2 overdue out of the 24 she is waiting on.
   *
   * It travels on `process_parameters` rather than a new column: the figure
   * feeds one sentence, `insights` has no `sample_size`, and a column would
   * buy aggregation nobody performs at the price of a migration.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const two: Invoice[] = [
    { id: 'a', amount: 100, currency: 'ILS' },
    { id: 'b', amount: 250, currency: 'ILS' },
  ];

  it('carries her unpaid total and what it counts', async () => {
    const result = await run(two, 24);

    expect(result!.processParameters?.sample_size).toBe(24);
    expect(result!.processParameters?.sample_unit).toBe('unpaid_invoice');
    /* The numerator stays the count of overdue invoices, not the money. */
    expect(result!.affectedCount).toBe(2);
  });

  it('still reports the finding when the count cannot be read', async () => {
    /*
     * The finding is true whether or not we can size it. Losing the card
     * because a second query failed would be the worse trade, so the
     * denominator is absent and the card simply says less.
     */
    const result = await run(two, null);

    expect(result).not.toBeNull();
    expect(result!.affectedCount).toBe(2);
    expect(result!.processParameters?.sample_size).toBeUndefined();
  });

  it('refuses a denominator smaller than the overdue set', async () => {
    /*
     * "2 of your 1 invoices" would read as a bug, and would be one. A count
     * below the rows already in hand means the two reads disagree, so the
     * share is withheld rather than printed.
     */
    const result = await run(two, 1);

    expect(result).not.toBeNull();
    expect(result!.processParameters?.sample_size).toBeUndefined();
  });

  it('refuses a zero denominator, which cannot be a population', async () => {
    const result = await run(two, 0);

    expect(result!.processParameters?.sample_size).toBeUndefined();
  });

  it('keeps the currency split beside the denominator, not instead of it', async () => {
    /* The two facts are independent and the card uses both. */
    const result = await run(two, 24);

    expect(result!.processParameters?.currency).toBe('ILS');
    expect(result!.processParameters?.sample_size).toBe(24);
  });
});
