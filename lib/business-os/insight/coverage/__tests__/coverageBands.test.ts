/**
 * The bands attached to a money finding, and the cases where none are.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The refusals are the point. An empty band reads as "nothing needs you", so a
 * split we cannot support must return NULL rather than zeroes — otherwise a
 * truncated invoice read or a finding about something else entirely would tell
 * an owner their books are clear.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { coverageBandsFor } from '../coverageBands';
import type { OutstandingInvoice } from '../../state/BusinessState';

const inv = (id: string, ageDays: number, amount: number | null = 300): OutstandingInvoice =>
  ({ id, ageDays, amount, currency: 'ILS' });

describe('coverageBandsFor', () => {
  it('splits the live case: two past the chaser, fourteen inside it', () => {
    const outstanding = [
      ...Array.from({ length: 14 }, (_, i) => inv(`in-${i}`, 10 + i, 305.14)),
      inv('past-61', 61),
      inv('past-68', 68),
    ];

    const bands = coverageBandsFor(outstanding.map(i => i.id), outstanding, 60);

    expect(bands).toEqual(
      expect.objectContaining({
        covered_to_day: 60,
        past_the_agent: 2,
        needs_you: expect.objectContaining({ count: 2 }),
        being_chased: expect.objectContaining({ count: 14 }),
      })
    );
    expect(bands?.needs_you.by_currency).toEqual([{ currency: 'ILS', amount: 600, items: 2 }]);
  });

  it('reports every invoice as the owner’s when nothing covers the work', () => {
    const outstanding = [inv('a', 5), inv('b', 90)];

    const bands = coverageBandsFor(['a', 'b'], outstanding, null);

    expect(bands?.covered_to_day).toBeNull();
    expect(bands?.needs_you.count).toBe(2);
    expect(bands?.being_chased.count).toBe(0);
    /* No agent means nothing has been passed, which is a different sentence. */
    expect(bands?.past_the_agent).toBe(0);
  });

  it('only splits the finding’s own invoices, not the whole book', () => {
    const outstanding = [inv('mine', 70), inv('somebody-elses', 80)];

    const bands = coverageBandsFor(['mine'], outstanding, 60);

    expect(bands?.needs_you.count).toBe(1);
    expect(bands?.needs_you.by_currency).toEqual([{ currency: 'ILS', amount: 300, items: 1 }]);
  });

  describe('returns null rather than empty bands', () => {
    it('for a finding about no particular thing', () => {
      /* A rate or a trend names no entity; "0 need you" would be a lie. */
      expect(coverageBandsFor(undefined, [inv('a', 70)], 60)).toBeNull();
      expect(coverageBandsFor([], [inv('a', 70)], 60)).toBeNull();
    });

    it('when none of the finding’s invoices are in the snapshot', () => {
      /*
       * Could be a truncated read, could be a finding about something else.
       * Either way there is nothing to split, and saying "nothing needs you"
       * is the one answer that is certainly wrong.
       */
      expect(coverageBandsFor(['unknown'], [inv('a', 70)], 60)).toBeNull();
    });
  });

  it('keeps currencies apart inside each band', () => {
    const outstanding: OutstandingInvoice[] = [
      { id: 'a', ageDays: 70, amount: 1000, currency: 'ILS' },
      { id: 'b', ageDays: 80, amount: 400, currency: 'USD' },
    ];

    const bands = coverageBandsFor(['a', 'b'], outstanding, 60);

    expect(bands?.needs_you.by_currency).toEqual([
      { currency: 'ILS', amount: 1000, items: 1 },
      { currency: 'USD', amount: 400, items: 1 },
    ]);
    expect(bands?.needs_you.by_currency.map(l => l.amount)).not.toContain(1400);
  });

  it('counts an unpriced invoice without pretending it is free', () => {
    const bands = coverageBandsFor(['a', 'b'], [inv('a', 70, null), inv('b', 80, 40)], 60);

    expect(bands?.needs_you.count).toBe(2);
    expect(bands?.needs_you.unreadable_money).toBe(1);
    expect(bands?.needs_you.by_currency).toEqual([{ currency: 'ILS', amount: 40, items: 1 }]);
  });

  it('puts an invoice with no readable due date on the owner', () => {
    /* An item we cannot place in time must not be hidden behind an agent. */
    const bands = coverageBandsFor(['a'], [inv('a', Number.NaN)], 60);

    expect(bands?.needs_you.count).toBe(1);
    expect(bands?.past_the_agent).toBe(0);
  });
});
