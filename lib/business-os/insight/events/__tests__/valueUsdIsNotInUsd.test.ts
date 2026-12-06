/**
 * `business_events.value_usd` is not in USD, and nothing may sum it as if it were.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE BUG THIS PINS
 *
 * The column name is a lie the triggers tell. All four write the row's NATIVE
 * amount into it — `tg_invoice_events` writes `NEW.amount`, `tg_proposal_events`
 * writes `NEW.total`, `tg_service_events` writes `NEW.price` — and the currency
 * survives only in `metadata->>'currency'`. There is no sibling currency column.
 *
 * `getTotalValue` was one `reduce` over `value_usd`, so on a business billing in
 * two currencies it added shekels to dollars. Measured live before the fix:
 * `invoice.created` totalled 65,705.38 and `payment.completed` 50,693.12 with
 * ILS and USD mixed into each. Its one caller stores that as
 * `cashflow.revenue_mtd` under a `usd` unit — 264 rows across 9 businesses —
 * and every baseline, percent_change and detector downstream inherited it.
 *
 * Same family as the fabricated zero this directory's sibling test pins: a
 * figure that cannot be stated honestly, stated anyway.
 *
 * The unreadable case is real rather than defensive. The currency key is absent
 * on 17 of 53 live `refund.completed` rows and on all 7 `service.updated` rows,
 * every one of which carries a value.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { BusinessEventService } from '../BusinessEventService';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

type Row = { value_usd: number | null; metadata: Record<string, unknown> | null };

/** A query chain that ignores every filter and resolves to the rows given. */
function mockSupabase(rows: Row[]) {
  return {
    from() {
      const chain: Record<string, unknown> = {
        then: (resolve: (v: { data: Row[]; error: null }) => unknown) =>
          resolve({ data: rows, error: null }),
      };
      for (const method of ['select', 'eq', 'not', 'in', 'gte', 'lte', 'order', 'limit']) {
        chain[method] = () => chain;
      }
      return chain;
    },
  };
}

function serviceWith(rows: Row[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new BusinessEventService(mockSupabase(rows) as any);
}

const USER = '08456106-aa50-4810-b12c-7ca84102da31';

describe('value_usd is summed per currency, never across them', () => {
  it('keeps two currencies apart instead of adding them', async () => {
    const { data } = await serviceWith([
      { value_usd: 1000, metadata: { currency: 'ILS' } },
      { value_usd: 250, metadata: { currency: 'ILS' } },
      { value_usd: 400, metadata: { currency: 'USD' } },
    ]).getTotalValue(USER);

    expect(data?.byCurrency).toEqual({ ILS: 1250, USD: 400 });
    /* The number the old code returned. It must not be reachable from here. */
    expect(Object.values(data?.byCurrency ?? {})).not.toContain(1650);
  });

  it('gives one currency its own total', async () => {
    const { data } = await serviceWith([
      { value_usd: 1000, metadata: { currency: 'ILS' } },
      { value_usd: 250, metadata: { currency: 'ILS' } },
    ]).getTotalValue(USER);

    expect(data?.byCurrency).toEqual({ ILS: 1250 });
    expect(data?.unreadableRows).toBe(0);
  });

  it('counts a row with no currency instead of folding it into one', async () => {
    const { data } = await serviceWith([
      { value_usd: 1000, metadata: { currency: 'ILS' } },
      { value_usd: 90, metadata: {} },
      { value_usd: 90, metadata: null },
    ]).getTotalValue(USER);

    expect(data?.byCurrency).toEqual({ ILS: 1000 });
    expect(data?.unreadableRows).toBe(2);
    expect(data?.rows).toBe(3);
  });

  it('never assumes USD for a malformed code', async () => {
    const { data } = await serviceWith([
      { value_usd: 500, metadata: { currency: 'dollars' } },
      { value_usd: 500, metadata: { currency: '' } },
      { value_usd: 500, metadata: { currency: 'US' } },
    ]).getTotalValue(USER);

    expect(data?.byCurrency).toEqual({});
    expect(data?.unreadableRows).toBe(3);
  });

  it('normalises case and padding, so one currency is not read as two', async () => {
    const { data } = await serviceWith([
      { value_usd: 10, metadata: { currency: 'ils' } },
      { value_usd: 10, metadata: { currency: ' ILS ' } },
    ]).getTotalValue(USER);

    expect(data?.byCurrency).toEqual({ ILS: 20 });
  });

  it('treats a non-numeric value as unreadable, not as zero', async () => {
    const { data } = await serviceWith([
      { value_usd: null, metadata: { currency: 'ILS' } },
      { value_usd: 40, metadata: { currency: 'ILS' } },
    ]).getTotalValue(USER);

    expect(data?.byCurrency).toEqual({ ILS: 40 });
    expect(data?.unreadableRows).toBe(1);
  });
});
