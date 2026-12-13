/**
 * Money figures one currency at a time, for the surfaces that print totals.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Money audit 2026-12-11, item #8. `totalMoney` returns flat fields beside
 * `byCurrency`. The flat ones add every currency together, which is fine for
 * "is anything owed at all" and wrong as a printed amount: ₪5,000 and $100
 * read "₪5,100" (CLAUDE.md § Currency: never sum money across currencies).
 *
 * With one currency `formatByCurrency` prints exactly what formatting the flat
 * field in that currency printed (`totalMoney` adds the flat field and the one
 * bucket identically), and an empty account prints the same zero in ILS. A
 * single-currency business sees no change by a character; that is pinned by
 * `lib/payments/__tests__/figuresByCurrency.test.ts`.
 *
 * Pure: no React, no I/O.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/payments/figuresByCurrency
 */

import { itemFlow, type MoneyCurrencyTotals, type MoneyItem } from './moneyItems';

/** The separator the Money page already uses between currencies. */
export const CURRENCY_SEPARATOR = '  ·  ';

/** How many currencies the totals hold. A proportional bar is only honest at one or fewer. */
export function currencyCount(byCurrency: Record<string, MoneyCurrencyTotals> | undefined | null): number {
  return Object.keys(byCurrency ?? {}).length;
}

/**
 * One figure per currency, joined; never a sum across them.
 *
 * Zero (or nothing) reads as one zero in ILS, the page's existing empty state.
 */
export function formatByCurrency(
  byCurrency: Record<string, MoneyCurrencyTotals> | undefined | null,
  pick: (c: MoneyCurrencyTotals) => number,
  format: (amount: number, currency: string) => string
): string {
  const codes = Object.keys(byCurrency ?? {});
  if (codes.length === 0) return format(0, 'ILS');
  return codes.map(code => format(pick(byCurrency![code]), code)).join(CURRENCY_SEPARATOR);
}

/**
 * A figure summed over rows, one total per currency.
 *
 * Each row is cut by currency first (its entries and plan periods), so even an
 * order holding two currencies splits rather than adds. `pick` reads the row's
 * `itemFlow`, the same function the rows and the summary use.
 */
export function groupTotalsByCurrency(
  items: MoneyItem[],
  pick: (flow: MoneyCurrencyTotals) => number
): Array<{ currency: string; amount: number }> {
  const totals = new Map<string, number>();

  for (const item of items) {
    const periods = item.plan?.periods ?? [];
    const currencies = new Set(
      [...item.entries.map(e => e.currency), ...periods.map(period => period.currency || item.currency)].filter(Boolean)
    );
    if (currencies.size === 0) currencies.add(item.currency);

    for (const currency of currencies) {
      const slice: MoneyItem = {
        ...item,
        entries: item.entries.filter(e => e.currency === currency),
        ...(item.plan
          ? { plan: { ...item.plan, periods: periods.filter(period => (period.currency || item.currency) === currency) } }
          : {}),
      };
      totals.set(currency, (totals.get(currency) ?? 0) + pick(itemFlow(slice)));
    }
  }

  return [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => ({ currency, amount }));
}
