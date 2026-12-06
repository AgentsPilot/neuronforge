/**
 * The hand-off, with the live case as the headline test.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * On the reporting account: 16 overdue invoices worth ₪4,872, and the card
 * reported all sixteen as the owner's problem. Fourteen were inside the invoice
 * chaser's window. The two that genuinely needed a person were at days 61 and
 * 68 — exactly the two past the agent's reach — and nothing on the card said
 * so.
 *
 * The invariants under test are the ones that make this safe rather than just
 * tidier: the bands PARTITION (nothing is dropped, nothing is counted twice,
 * INV-5), money never crosses a currency (INV-8), and every unknown lands on
 * the owner's side because an item nobody acts on must never be hidden.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { splitByCoverage, type CoverableItem } from '../splitByCoverage';

const inv = (id: string, ageDays: number, amount: number | null = 300, currency = 'ILS'): CoverableItem =>
  ({ id, ageDays, amount, currency });

describe('splitByCoverage', () => {
  describe('the live case', () => {
    /* 14 inside a 60-day window, 2 past it — the account as it actually is. */
    const sixteen = [
      ...Array.from({ length: 14 }, (_, i) => inv(`in-${i}`, 10 + i, 305.14)),
      inv('past-61', 61, 300),
      inv('past-68', 68, 300),
    ];

    it('puts the two past the agent on the owner, and the fourteen on the agent', () => {
      const split = splitByCoverage(sixteen, 60);

      expect(split.needsYou.count).toBe(2);
      expect(split.beingChased.count).toBe(14);
      expect(split.needsYou.items.map(i => i.id)).toEqual(['past-61', 'past-68']);
    });

    it('names the day the chaser stops, so the card can say why those two', () => {
      const split = splitByCoverage(sixteen, 60);

      expect(split.coveredToDay).toBe(60);
      expect(split.pastTheAgent.map(i => i.id)).toEqual(['past-61', 'past-68']);
    });

    it('gives each band its own money, per currency', () => {
      const split = splitByCoverage(sixteen, 60);

      expect(split.needsYou.byCurrency).toEqual([{ currency: 'ILS', amount: 600, items: 2 }]);
      expect(split.beingChased.byCurrency).toEqual([
        { currency: 'ILS', amount: 4271.96, items: 14 },
      ]);
    });
  });

  describe('the bands partition (INV-5)', () => {
    const items = [inv('a', 5), inv('b', 70), inv('c', 60), inv('d', 61)];

    it('every item lands in exactly one band', () => {
      const split = splitByCoverage(items, 60);

      const landed = [...split.needsYou.items, ...split.beingChased.items].map(i => i.id).sort();
      expect(landed).toEqual(['a', 'b', 'c', 'd']);
    });

    it('the bands never share an item', () => {
      const split = splitByCoverage(items, 60);

      const needs = new Set(split.needsYou.items.map(i => i.id));
      const chased = split.beingChased.items.map(i => i.id);
      expect(chased.some(id => needs.has(id))).toBe(false);
    });

    it('counts add up to the input, so nothing is dropped', () => {
      const split = splitByCoverage(items, 60);

      expect(split.needsYou.count + split.beingChased.count).toBe(items.length);
    });

    it('pastTheAgent is a subset of needsYou, never a third band', () => {
      const split = splitByCoverage(items, 60);

      const needs = new Set(split.needsYou.items.map(i => i.id));
      expect(split.pastTheAgent.every(i => needs.has(i.id))).toBe(true);
    });
  });

  describe('the boundary day', () => {
    it('an item exactly on the last day is still covered', () => {
      const split = splitByCoverage([inv('x', 60)], 60);
      expect(split.beingChased.count).toBe(1);
      expect(split.needsYou.count).toBe(0);
    });

    it('one day past it is the owner’s', () => {
      const split = splitByCoverage([inv('x', 61)], 60);
      expect(split.needsYou.count).toBe(1);
      expect(split.pastTheAgent).toHaveLength(1);
    });

    it('an item younger than the agent’s start is covered, because the agent reaches it later', () => {
      const split = splitByCoverage([inv('x', 1)], 60);
      expect(split.beingChased.count).toBe(1);
    });
  });

  describe('when nothing covers the work', () => {
    it('every item is the owner’s', () => {
      const split = splitByCoverage([inv('a', 5), inv('b', 90)], null);

      expect(split.needsYou.count).toBe(2);
      expect(split.beingChased.count).toBe(0);
    });

    it('nothing is reported as past an agent, because there is no agent', () => {
      const split = splitByCoverage([inv('a', 90)], null);

      expect(split.coveredToDay).toBeNull();
      expect(split.pastTheAgent).toEqual([]);
    });
  });

  describe('every unknown lands on the owner', () => {
    it('an unreadable age is not hidden behind an agent', () => {
      const split = splitByCoverage([inv('x', NaN)], 60);

      expect(split.needsYou.count).toBe(1);
      expect(split.beingChased.count).toBe(0);
    });

    it('and is not claimed to be past the agent either, since we do not know that', () => {
      const split = splitByCoverage([inv('x', NaN)], 60);

      expect(split.pastTheAgent).toEqual([]);
    });

    it('a nonsensical coverage day means nothing is covered', () => {
      const split = splitByCoverage([inv('x', 5)], NaN);

      expect(split.needsYou.count).toBe(1);
      expect(split.coveredToDay).toBeNull();
    });
  });

  describe('money', () => {
    it('keeps two currencies apart within a band', () => {
      const split = splitByCoverage(
        [inv('a', 70, 1000, 'ILS'), inv('b', 80, 400, 'USD')],
        60
      );

      expect(split.needsYou.byCurrency).toEqual([
        { currency: 'ILS', amount: 1000, items: 1 },
        { currency: 'USD', amount: 400, items: 1 },
      ]);
      expect(split.needsYou.byCurrency.map(l => l.amount)).not.toContain(1400);
    });

    it('counts an unreadable amount instead of treating it as zero', () => {
      const split = splitByCoverage([inv('a', 70, null), inv('b', 80, 40)], 60);

      expect(split.needsYou.byCurrency).toEqual([{ currency: 'ILS', amount: 40, items: 1 }]);
      expect(split.needsYou.unreadableMoney).toBe(1);
      /* Still in the band: the item needs the owner whether or not we can price it. */
      expect(split.needsYou.count).toBe(2);
    });

    it('never assumes a currency for a malformed code', () => {
      const split = splitByCoverage([inv('a', 70, 100, 'dollars')], 60);

      expect(split.needsYou.byCurrency).toEqual([]);
      expect(split.needsYou.unreadableMoney).toBe(1);
    });

    it('normalises case and padding, so one currency is not read as two', () => {
      const split = splitByCoverage([inv('a', 70, 10, 'ils'), inv('b', 80, 10, ' ILS ')], 60);

      expect(split.needsYou.byCurrency).toEqual([{ currency: 'ILS', amount: 20, items: 2 }]);
    });
  });

  it('survives an empty list without inventing a band', () => {
    const split = splitByCoverage([], 60);

    expect(split.needsYou.count).toBe(0);
    expect(split.beingChased.count).toBe(0);
    expect(split.needsYou.byCurrency).toEqual([]);
  });
});
