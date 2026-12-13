/**
 * A money figure is printed once PER CURRENCY, never as one sum of ₪ and $.
 *
 * Money audit 2026-12-11, item #8: the Money page tiles and the CRM client card
 * printed `totalMoney`'s flat fields (cross-currency sums) in one currency, so
 * ₪5,000 and $100 read "₪5,100".
 *
 * The single-currency output must not move by a character: that is pinned
 * here against the formatter the page used before (`asMoney(flat)`), including
 * the empty account (SA, Fix C review point 2).
 */

import { buildMoneyItems, totalMoney, type MoneyCurrencyTotals } from '@/lib/payments/moneyItems';
import { currencyCount, formatByCurrency, groupTotalsByCurrency } from '@/lib/payments/figuresByCurrency';

const fmt = (amount: number, currency: string) => `${currency} ${amount.toFixed(2)}`;

const bucket = (over: Partial<MoneyCurrencyTotals>): MoneyCurrencyTotals => ({
  collected: 0,
  outstanding: 0,
  refunded: 0,
  cancelled: 0,
  overdue: 0,
  ...over,
});

const paid = (id: string, amount: number, currency: string) => ({
  invoice: {
    id,
    amount,
    currency,
    status: 'paid',
    created_at: '2026-11-01T00:00:00Z',
    paid_at: '2026-11-02T00:00:00Z',
  },
  tx: {
    id: `tx-${id}`,
    amount,
    currency,
    status: 'succeeded',
    invoice_id: id,
    paid_at: '2026-11-02T00:00:00Z',
    created_at: '2026-11-02T00:00:00Z',
  },
});

describe('formatByCurrency', () => {
  it('two currencies: two figures, never one sum', () => {
    const totals = { collected: 5100, byCurrency: { ILS: bucket({ collected: 5000 }), USD: bucket({ collected: 100 }) } };
    const text = formatByCurrency(totals.byCurrency, c => c.collected, fmt);
    expect(text).toBe('ILS 5000.00  ·  USD 100.00');
    expect(text).not.toContain('5100');
  });

  it('one currency: exactly what the old flat formatter printed', () => {
    const a = paid('a', 120, 'ILS');
    const b = paid('b', 80.5, 'ILS');
    const totals = totalMoney(
      buildMoneyItems({ invoices: [a.invoice, b.invoice], transactions: [a.tx, b.tx] })
    );
    const primary = Object.keys(totals.byCurrency)[0] ?? 'ILS';
    const asMoney = (n: number) => fmt(n, primary);

    for (const pick of [
      (c: MoneyCurrencyTotals) => c.collected,
      (c: MoneyCurrencyTotals) => c.outstanding,
      (c: MoneyCurrencyTotals) => c.refunded,
      (c: MoneyCurrencyTotals) => c.cancelled,
      (c: MoneyCurrencyTotals) => c.overdue,
    ]) {
      expect(formatByCurrency(totals.byCurrency, pick, fmt)).toBe(asMoney(pick(totals)));
    }
  });

  it('an empty account: the same zero the page always printed', () => {
    const totals = totalMoney([]);
    const primary = Object.keys(totals.byCurrency)[0] ?? 'ILS';
    expect(formatByCurrency(totals.byCurrency, c => c.collected, fmt)).toBe(fmt(totals.collected, primary));
    expect(formatByCurrency(undefined, c => c.collected, fmt)).toBe(fmt(0, 'ILS'));
  });

  it('counts the currencies, so the page can hide a bar that would mix them', () => {
    expect(currencyCount({ ILS: bucket({}) })).toBe(1);
    expect(currencyCount({ ILS: bucket({}), USD: bucket({}) })).toBe(2);
    expect(currencyCount(undefined)).toBe(0);
  });
});

describe('groupTotalsByCurrency', () => {
  it('adds rows only within one currency', () => {
    const a = paid('a', 500, 'ILS');
    const b = paid('b', 100, 'USD');
    const items = buildMoneyItems({ invoices: [a.invoice, b.invoice], transactions: [a.tx, b.tx] });
    expect(groupTotalsByCurrency(items, flow => flow.collected)).toEqual([
      { currency: 'ILS', amount: 500 },
      { currency: 'USD', amount: 100 },
    ]);
  });
});
