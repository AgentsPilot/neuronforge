/**
 * The figure the owner is shown and the figure she is judged against are one.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DEFECT
 *
 * `cashflow.ar_overdue_usd` had two writers that disagreed about which invoices
 * are overdue:
 *
 *   CashArOverdueDetector   pending|sent|overdue, due_date more than 7 days past
 *                           → the figure on the card
 *   MetricsComputeService   status = 'overdue' only, ANY due date
 *                           → the series the outcome loop re-reads to judge her
 *
 * On live account c22f6871 that was 2 invoices and 222.04 against 4 and 514.04,
 * because two invoices one and three days late were flagged `overdue` and were
 * not yet overdue by the clock. She is shown one and judged against the other.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PART SOURCE, PART BEHAVIOUR
 *
 * The behaviour is testable: one function, one answer. The "both callers use
 * it" half is a SHAPE — a second caller re-deriving the selection would pass
 * every behavioural test while reintroducing the defect — so it is asserted on
 * the source.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import {
  OVERDUE_AFTER_DAYS,
  UNPAID_INVOICE_STATUSES,
  UNKNOWN_CURRENCY,
  moneyHasNotMoved,
  overdueSelector,
  totalOverdue,
} from '../overdueReceivables';

const ROOT = join(__dirname, '..', '..', '..');

/** Comments blanked, so assertions are about code and not about prose. */
function code(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length));
}

const DETECTOR = 'lib/business-os/insight/detectors/catalog/CashArOverdueDetector.ts';
const METRIC = 'lib/business-os/insight/metrics/MetricsComputeService.ts';

describe('the selection', () => {
  const NOW = new Date('2026-12-05T12:00:00.000Z');

  it('is the date, not the stored flag', () => {
    /*
     * `status = 'overdue'` is maintained by `markOverdueInvoices`, so an
     * invoice still marked `sent` sixty days past due is genuinely overdue and
     * invisible to a flag read. Every unpaid status is selected and the date
     * decides.
     */
    expect([...UNPAID_INVOICE_STATUSES]).toEqual(['pending', 'sent', 'overdue']);
    expect(overdueSelector(NOW).statuses).toEqual(['pending', 'sent', 'overdue']);
  });

  it('starts seven days after the due date', () => {
    expect(OVERDUE_AFTER_DAYS).toBe(7);
    expect(overdueSelector(NOW).asOfDate).toBe('2026-11-28T12:00:00.000Z');
  });

  it('is not the far-future cutoff the metric used to pass', () => {
    /* `asOfDate: '9999-12-31'` neutralised the date test entirely. */
    expect(overdueSelector(NOW).asOfDate.startsWith('9999')).toBe(false);
  });
});

describe('money that has already moved is not owed', () => {
  /*
   * `markOverdueInvoices` carries a long note about this: an invoice can be
   * paid, or paid and refunded, while its status still reads `sent`, and a
   * client was emailed asking for money they had already paid. That note
   * guarded the WRITE path only.
   */
  it('drops a paid invoice', () => {
    expect(moneyHasNotMoved({ paid_at: '2026-12-01T00:00:00Z' })).toBe(false);
  });

  it('drops a refunded invoice', () => {
    expect(moneyHasNotMoved({ refunded_at: '2026-12-01T00:00:00Z' })).toBe(false);
  });

  it('drops one with a refund in progress', () => {
    expect(moneyHasNotMoved({ refund_status: 'pending' })).toBe(false);
  });

  it("keeps one whose refund_status is the column's default", () => {
    /* `NOT NULL DEFAULT 'none'` (20260828d): 'none' means no refund. */
    expect(moneyHasNotMoved({ refund_status: 'none' })).toBe(true);
    expect(moneyHasNotMoved({})).toBe(true);
  });

  it('excludes it from the total, not just from the list', () => {
    const owed = totalOverdue([
      { amount: 100, currency: 'ILS' },
      { amount: 400, currency: 'ILS', paid_at: '2026-12-01T00:00:00Z' },
    ]);

    expect(owed.total).toBe(100);
    expect(owed.counted).toHaveLength(1);
  });
});

describe('the total', () => {
  it('is reported with one currency', () => {
    const owed = totalOverdue([
      { amount: 100, currency: 'ILS' },
      { amount: '250.50', currency: 'ils' },
    ]);

    expect(owed.total).toBe(350.5);
    expect(owed.singleCurrency).toBe('ILS');
  });

  it('is refused across currencies, and the split survives', () => {
    const owed = totalOverdue([
      { amount: 720, currency: 'ILS' },
      { amount: 3932.5, currency: 'USD' },
    ]);

    expect(owed.total).toBeNull();
    expect(owed.singleCurrency).toBeNull();
    expect(owed.counted).toHaveLength(2);
    expect(owed.byCurrency).toEqual(
      expect.arrayContaining([
        { currency: 'ILS', amount: 720 },
        { currency: 'USD', amount: 3932.5 },
      ])
    );
  });

  it('grades on the largest real debt, never the sum', () => {
    const owed = totalOverdue([
      { amount: 720, currency: 'ILS' },
      { amount: 3932.5, currency: 'USD' },
    ]);

    expect(owed.largest).toBe(3932.5);
    expect(owed.largest).not.toBe(4652.5);
  });

  it('buckets an unreadable code on its own', () => {
    const owed = totalOverdue([
      { amount: 100, currency: 'ILS' },
      { amount: 50, currency: null },
    ]);

    expect(owed.byCurrency).toEqual(
      expect.arrayContaining([
        { currency: 'ILS', amount: 100 },
        { currency: UNKNOWN_CURRENCY, amount: 50 },
      ])
    );
    expect(owed.total).toBeNull();
  });

  it('counts nothing when every amount is unreadable', () => {
    const owed = totalOverdue([
      { amount: 0, currency: 'ILS' },
      { amount: 'not a number', currency: 'ILS' },
    ]);

    expect(owed.counted).toHaveLength(0);
    expect(owed.total).toBeNull();
    expect(owed.largest).toBe(0);
  });
});

describe('both writers of the key use this declaration', () => {
  it('the detector does', () => {
    const src = code(DETECTOR);

    expect(src).toContain('overdueSelector(');
    expect(src).toContain('totalOverdue(');
  });

  it('the metric does', () => {
    const src = code(METRIC);

    expect(src).toContain('overdueSelector(');
    expect(src).toContain('totalOverdue(');
  });

  it('neither re-declares the statuses or the cutoff', () => {
    for (const path of [DETECTOR, METRIC]) {
      const src = code(path);

      expect(src).not.toContain("statuses: ['overdue']");
      expect(src).not.toContain('9999-12-31');
      expect(src).not.toMatch(/statuses:\s*\[\s*'pending'/);
    }
  });
});
