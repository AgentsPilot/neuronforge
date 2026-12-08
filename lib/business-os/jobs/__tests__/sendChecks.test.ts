/**
 * The two A3 rule checks, as pure reasoning (Learning Loop Phase A slice 8,
 * task 8.2; A3-R4 to A3-R7, OQ-5, OQ-6, W-Q13).
 *
 * Each check both ways, the thin-history hold, the same-currency rule, both
 * reasons at once, and the rule that a check which cannot read its facts
 * holds rather than sends. Pure: no repository, no network.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import {
  AMOUNT_OVER_NORMAL_FACTOR,
  MIN_PAID_INVOICES,
  PAID_HISTORY_MONTHS,
  SEND_CHECK_REASONS,
  amountsInCurrency,
  combinePaidHistory,
  evaluateMoneyChecks,
  historySince,
  median,
  normalCurrency,
  type PaidInvoiceAmount,
} from '../sendChecks';

/** The shared fixture: five paid ILS invoices around 500, median 500. */
const ILS_HISTORY: PaidInvoiceAmount[] = [400, 450, 500, 550, 600].map(amount => ({ amount, currency: 'ILS' }));

describe('the owner decisions are the constants', () => {
  it('2x the usual amount, 5 paid invoices, 12 months', () => {
    expect(AMOUNT_OVER_NORMAL_FACTOR).toBe(2);
    expect(MIN_PAID_INVOICES).toBe(5);
    expect(PAID_HISTORY_MONTHS).toBe(12);
  });

  it('historySince is twelve months back', () => {
    expect(historySince(new Date('2026-12-08T10:00:00Z')).toISOString()).toBe('2025-12-08T10:00:00.000Z');
  });
});

describe('median', () => {
  it('odd, even, empty, and ignores what is not a number', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 10])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(median([NaN, 4, Infinity])).toBe(4);
  });
});

describe('check 1, unusual amount (A3-R4)', () => {
  it('₪1,200 against a usual ₪500 is held amount_over_normal', () => {
    const result = evaluateMoneyChecks({ amount: 1200, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: true });
    expect(result.reasons).toEqual(['amount_over_normal']);
    expect(result.inputs).toMatchObject({ amount: 1200, currency: 'ILS', median: 500, sample_size: 5, paid_before: true });
  });

  it('₪900 to a client who has paid before passes (under 2x)', () => {
    expect(evaluateMoneyChecks({ amount: 900, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: true }).reasons).toEqual([]);
  });

  it('exactly 2x is not over 2x', () => {
    expect(evaluateMoneyChecks({ amount: 1000, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: true }).reasons).toEqual([]);
    expect(evaluateMoneyChecks({ amount: 1000.01, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: true }).reasons).toEqual([
      'amount_over_normal',
    ]);
  });
});

describe('thin history (A3-R5 as amended by OQ-6)', () => {
  it('fewer than 5 paid invoices in the currency holds every money message, however small', () => {
    const four = ILS_HISTORY.slice(0, 4);
    const result = evaluateMoneyChecks({ amount: 10, currency: 'ILS', paidInvoices: four, paidBefore: true });
    expect(result.reasons).toEqual(['not_enough_history']);
    expect(result.inputs).toMatchObject({ median: null, sample_size: 4 });
  });

  it('no history at all holds too', () => {
    expect(evaluateMoneyChecks({ amount: 10, currency: 'ILS', paidInvoices: [], paidBefore: true }).reasons).toEqual([
      'not_enough_history',
    ]);
  });

  it('exactly 5 is enough', () => {
    expect(evaluateMoneyChecks({ amount: 10, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: true }).reasons).toEqual([]);
  });
});

describe('the same currency only, never mixed (A3-R4, CLAUDE.md currency)', () => {
  it('USD-only history: a EUR reminder does not use the USD median, it has no history', () => {
    const usd = [100, 100, 100, 100, 100, 100].map(amount => ({ amount, currency: 'USD' }));
    const result = evaluateMoneyChecks({ amount: 150, currency: 'EUR', paidInvoices: usd, paidBefore: true });
    expect(result.reasons).toEqual(['not_enough_history']);
    expect(result.inputs).toMatchObject({ currency: 'EUR', median: null, sample_size: 0 });
  });

  it('a mixed history counts only the message currency, so another currency cannot lift or lower the usual', () => {
    const mixed: PaidInvoiceAmount[] = [
      ...ILS_HISTORY,
      { amount: 1_000_000, currency: 'USD' },
      { amount: 1_000_000, currency: 'USD' },
      { amount: 1, currency: 'EUR' },
    ];
    const result = evaluateMoneyChecks({ amount: 1200, currency: 'ILS', paidInvoices: mixed, paidBefore: true });
    expect(result.inputs).toMatchObject({ median: 500, sample_size: 5 });
    expect(result.reasons).toEqual(['amount_over_normal']);
  });

  it('currency codes compare by their upper-case code; anything that is not a code is no currency', () => {
    expect(normalCurrency(' ils ')).toBe('ILS');
    expect(normalCurrency('₪')).toBeNull();
    expect(normalCurrency(null)).toBeNull();
    expect(amountsInCurrency([{ amount: 3, currency: 'ils' }, { amount: 4, currency: 'USD' }], 'ILS')).toEqual([3]);
  });
});

describe('check 2, never paid (A3-R6)', () => {
  it('a client who never paid is held never_paid', () => {
    const result = evaluateMoneyChecks({ amount: 500, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: false });
    expect(result.reasons).toEqual(['never_paid']);
    expect(result.inputs.paid_before).toBe(false);
  });

  it('a client who has paid passes', () => {
    expect(evaluateMoneyChecks({ amount: 500, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: true }).reasons).toEqual([]);
  });

  it('a message with no client on it is held check_unreadable, never "never paid" about a client nobody looked up (CR8-2)', () => {
    const result = evaluateMoneyChecks({ amount: 500, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: null });
    expect(result.reasons).toEqual(['check_unreadable']);
    expect(result.inputs.paid_before).toBeNull();
  });

  it('no client and no history readable: one check_unreadable, not two', () => {
    expect(evaluateMoneyChecks({ amount: 500, currency: 'ILS', paidInvoices: 'unreadable', paidBefore: null }).reasons).toEqual([
      'check_unreadable',
    ]);
  });
});

describe('both checks trip: one result with both reasons', () => {
  it('₪1,200 to a never-paid client', () => {
    const result = evaluateMoneyChecks({ amount: 1200, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: false });
    expect(result.reasons).toEqual(['amount_over_normal', 'never_paid']);
  });

  it('thin history and a never-paid client', () => {
    const result = evaluateMoneyChecks({ amount: 1, currency: 'ILS', paidInvoices: [], paidBefore: false });
    expect(result.reasons).toEqual(['not_enough_history', 'never_paid']);
  });
});

describe('a check that cannot read its facts holds, never sends', () => {
  it.each([
    ['the history read failed', { amount: 500, currency: 'ILS', paidInvoices: 'unreadable' as const, paidBefore: true }],
    ['the paid-before read failed', { amount: 500, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: 'unreadable' as const }],
    ['no amount', { amount: null, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: true }],
    ['no currency', { amount: 500, currency: null, paidInvoices: ILS_HISTORY, paidBefore: true }],
    ['an amount that is not a number', { amount: NaN, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: true }],
  ])('%s: check_unreadable', (_label, facts) => {
    expect(evaluateMoneyChecks(facts).reasons).toContain('check_unreadable');
  });

  it('both reads failed: one check_unreadable, not two', () => {
    const result = evaluateMoneyChecks({ amount: 500, currency: 'ILS', paidInvoices: 'unreadable', paidBefore: 'unreadable' });
    expect(result.reasons).toEqual(['check_unreadable']);
    expect(result.inputs).toMatchObject({ median: null, sample_size: null, paid_before: null });
  });
});

describe('every amount the message asks for, each in its own currency (CR8-1)', () => {
  it('a ₪400 anchor with a ₪5,000 sibling is held amount_over_normal, and the card figure is the sibling', () => {
    const result = evaluateMoneyChecks({
      amount: 400,
      currency: 'ILS',
      amounts: [
        { amount: 400, currency: 'ILS' },
        { amount: 5000, currency: 'ILS' },
      ],
      paidInvoices: ILS_HISTORY,
      paidBefore: true,
    });
    expect(result.reasons).toEqual(['amount_over_normal']);
    expect(result.inputs).toMatchObject({ amount: 5000, currency: 'ILS', median: 500, invoices_named: 2 });
  });

  it('never summed: two ₪600 invoices (₪1,200 together) are each normal, so it passes', () => {
    const result = evaluateMoneyChecks({
      amount: 600,
      currency: 'ILS',
      amounts: [
        { amount: 600, currency: 'ILS' },
        { amount: 600, currency: 'ILS' },
      ],
      paidInvoices: ILS_HISTORY,
      paidBefore: true,
    });
    expect(result.reasons).toEqual([]);
    expect(result.inputs).toMatchObject({ amount: 600, invoices_named: 2 });
  });

  it('mixed currencies: each against its own median; a USD invoice normal for USD is not judged by the ILS median', () => {
    const usd = [100, 100, 100, 100, 100].map(amount => ({ amount, currency: 'USD' }));
    const ok = evaluateMoneyChecks({
      amount: 500,
      currency: 'ILS',
      amounts: [
        { amount: 500, currency: 'ILS' },
        { amount: 150, currency: 'USD' },
      ],
      paidInvoices: [...ILS_HISTORY, ...usd],
      paidBefore: true,
    });
    expect(ok.reasons).toEqual([]);

    const usdTrips = evaluateMoneyChecks({
      amount: 500,
      currency: 'ILS',
      amounts: [
        { amount: 500, currency: 'ILS' },
        { amount: 900, currency: 'USD' },
      ],
      paidInvoices: [...ILS_HISTORY, ...usd],
      paidBefore: true,
    });
    expect(usdTrips.reasons).toEqual(['amount_over_normal']);
    expect(usdTrips.inputs).toMatchObject({ amount: 900, currency: 'USD', median: 100, sample_size: 5 });
  });

  it('a sibling in a currency with thin history holds not_enough_history beside the anchor', () => {
    const result = evaluateMoneyChecks({
      amount: 500,
      currency: 'ILS',
      amounts: [
        { amount: 500, currency: 'ILS' },
        { amount: 50, currency: 'EUR' },
      ],
      paidInvoices: ILS_HISTORY,
      paidBefore: true,
    });
    expect(result.reasons).toEqual(['not_enough_history']);
  });

  it('no amounts list: the one amount, invoices_named 1', () => {
    expect(evaluateMoneyChecks({ amount: 500, currency: 'ILS', paidInvoices: ILS_HISTORY, paidBefore: true }).inputs.invoices_named).toBe(1);
  });
});

describe('the history is paid invoices and payments, a payment that settled a counted invoice counted once (owner, 2026-12-08)', () => {
  it('six paid booking payments and no invoices is enough history', () => {
    const payments = [300, 400, 500, 500, 600, 700].map(amount => ({ amount, currency: 'ILS', invoice_id: null }));
    const history = combinePaidHistory([], payments);
    expect(history).toHaveLength(6);
    expect(evaluateMoneyChecks({ amount: 500, currency: 'ILS', paidInvoices: history, paidBefore: true }).reasons).toEqual([]);
  });

  it('a payment linked to a counted invoice is counted once; one linked to an uncounted invoice counts', () => {
    const history = combinePaidHistory(
      [{ id: 'inv-1', amount: 500, currency: 'ILS' }],
      [
        { amount: 500, currency: 'ILS', invoice_id: 'inv-1' },
        { amount: 450, currency: 'ILS', invoice_id: 'inv-old' },
        { amount: 300, currency: 'ILS', invoice_id: null },
      ]
    );
    expect(history).toEqual([
      { amount: 500, currency: 'ILS' },
      { amount: 450, currency: 'ILS' },
      { amount: 300, currency: 'ILS' },
    ]);
  });
});

describe('every reason has held-card copy in en, he and es, with no em dash', () => {
  const files = ['en', 'he', 'es'].map(lang =>
    readFileSync(join(process.cwd(), `lib/business-os/translations/${lang}.ts`), 'utf8')
  );

  it.each(SEND_CHECK_REASONS.map(reason => [reason]))('held.reason.%s', reason => {
    for (const file of files) {
      const line = file.split('\n').find(l => l.includes(`'held.reason.${reason}':`));
      expect(line).toBeDefined();
      expect(line).not.toContain('—');
    }
  });

  it('the usual-amount line takes the figure, the thin-history line the threshold', () => {
    for (const file of files) {
      expect(file.split('\n').find(l => l.includes("'held.reason.amount_over_normal_usual':"))).toContain('{usual}');
      expect(file.split('\n').find(l => l.includes("'held.reason.not_enough_history':"))).toContain('{count}');
    }
  });

  it('the checks read no plugin and call no model (A3-R7)', () => {
    const src = readFileSync(join(process.cwd(), 'lib/business-os/jobs/sendChecks.ts'), 'utf8');
    expect(src).not.toMatch(/^import /m);
    expect(src).not.toMatch(/gmail|outlook|stripe|getProviderFactory|openai|anthropic/i);
  });
});
