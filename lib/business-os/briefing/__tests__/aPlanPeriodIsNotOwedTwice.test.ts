/**
 * The same money, told once.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A payment plan collects its periods one of two ways, and only one of them
 * writes an invoice:
 *
 *   · a Stripe SUBSCRIPTION charges the stored card, and writes no invoice
 *     until the charge succeeds — so a pending period exists ONLY as an
 *     instalment row
 *   · an INVOICE-BACKED plan raises an invoice per period up front — so that
 *     period is an instalment row AND an issued invoice
 *
 * The briefing reads both tables and said both things. Live on 2026-12-08:
 *
 *     "Tal Omer still owes $684.04."              ← includes INV-00032, $50
 *     "2 plan payments are due, $80 in total."    ← includes the same $50
 *
 * Neither total was wrong by itself, and the briefing never adds them. But an
 * owner reading the two lines together counts that $50 twice and believes Tal
 * owes $734. The fix withholds a period the owed line is already carrying.
 *
 * WHAT MUST NOT HAPPEN IS THE OVER-CORRECTION. "Has an invoice" is the wrong
 * test: a period whose invoice is a draft, or was voided, appears in no other
 * line, and dropping it would delete money from the briefing rather than
 * de-duplicate it. Only a period matched against the OWED SET is withheld.
 * ─────────────────────────────────────────────────────────────────────────────
 */

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import { summariseMoney } from '../BriefingFactsService';

/**
 * The two issued invoices the briefing reads. Only `sent`/`pending`/`overdue`
 * reach `summariseMoney` — see `ISSUED_INVOICE_STATUSES` — so a draft or a
 * voided invoice is simply absent from this list, which is what makes the
 * draft case below a real one rather than a hypothetical.
 */
const ISSUED_INVOICES = [
  // INV-00032: period 2 of "CleanUp based Invoice", raised as an invoice.
  { id: 'inv-32', contact_name: 'Tal Omer', amount: 50, currency: 'USD', status: 'overdue', due_date: '2026-12-05' },
  // An ordinary invoice, nothing to do with any plan.
  { id: 'inv-40', contact_name: 'Tal Omer', amount: 120, currency: 'USD', status: 'sent', due_date: '2026-12-09' },
];

/** The two periods due, exactly as the live rows stood. */
const SUBSCRIPTION_PERIOD = {
  amount: 30,
  currency: 'USD',
  due_date: '2026-12-08',
  status: 'pending',
  invoice_id: null,
};
const INVOICED_PERIOD = {
  amount: 50,
  currency: 'USD',
  due_date: '2026-12-05',
  status: 'billed',
  invoice_id: 'inv-32',
};

const money = (invoices: unknown[], instalments: unknown[]) =>
  summariseMoney(invoices as never, [], [], instalments as never);

describe('a plan period the owed line already carries', () => {
  it('is not also reported as a plan payment due', () => {
    const result = money(ISSUED_INVOICES, [SUBSCRIPTION_PERIOD, INVOICED_PERIOD]);

    expect(result.instalmentsDue).toEqual([
      expect.objectContaining({ amount: 30, currency: 'USD' }),
    ]);
  });

  it('leaves the owed total untouched: the invoice is still owed', () => {
    const result = money(ISSUED_INVOICES, [SUBSCRIPTION_PERIOD, INVOICED_PERIOD]);

    // $50 + $120, one person, one currency. Withholding the INSTALMENT must
    // not withhold the invoice behind it.
    expect(result.totalOwed).toBe(170);
    expect(result.owed).toHaveLength(1);
  });

  it('no longer tells the owner about $80 of plan payments', () => {
    const result = money(ISSUED_INVOICES, [SUBSCRIPTION_PERIOD, INVOICED_PERIOD]);
    const total = result.instalmentsDue.reduce((sum, i) => sum + i.amount, 0);

    // The live defect, as one number: $80 counted a $50 that $684.04 held.
    expect(total).toBe(30);
  });
});

describe('what must still be reported', () => {
  it('keeps a subscription period, which no invoice carries', () => {
    const result = money(ISSUED_INVOICES, [SUBSCRIPTION_PERIOD]);

    expect(result.instalmentsDue).toHaveLength(1);
  });

  it('keeps a period whose invoice is NOT in the owed set', () => {
    /*
     * The draft and the voided case. Its invoice exists, so "has an invoice"
     * would drop it — but it reaches the owner through no other line, so
     * dropping it loses money rather than de-duplicating it.
     */
    const draftBacked = { ...INVOICED_PERIOD, invoice_id: 'inv-draft-99' };
    const result = money(ISSUED_INVOICES, [draftBacked]);

    expect(result.instalmentsDue).toEqual([
      expect.objectContaining({ amount: 50 }),
    ]);
  });

  it('keeps every period when the invoice list is empty', () => {
    // The truncation direction: an unrecognised period is reported, as it was
    // before this fix. The failure mode is the old behaviour, never lost money.
    const result = money([], [SUBSCRIPTION_PERIOD, INVOICED_PERIOD]);

    expect(result.instalmentsDue).toHaveLength(2);
  });

  it('still counts a failing card, even one an invoice carries', () => {
    /*
     * `retrying` is a fact about a CARD, not about money owed, so it is not a
     * second telling of anything in `owed`. An invoice-backed period that keeps
     * failing is the one the owner most needs told.
     */
    const failing = { ...INVOICED_PERIOD, retry_count: 2 };
    const result = money(ISSUED_INVOICES, [failing]);

    expect(result.instalmentsDue).toHaveLength(0);
    expect(result.retrying).toBe(1);
  });
});
