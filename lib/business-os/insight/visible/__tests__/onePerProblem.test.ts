/**
 * One card per problem, with its parts inside it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DECK THE OWNER READ, AND COULD NOT
 *
 * Thirteen cards for about seven problems. Four were the same unpaid invoices
 * at four different totals (₪8,246.69 / ₪4,871.70 / ₪1,000, plus a summary
 * adding ₪4,872 + ₪1,000 as though the aging three were not part of the
 * sixteen). Four were the same nine people, counted twenty-four times.
 *
 * Verified against the invoices themselves, the money family is a clean
 * partition and nothing said so:
 *
 *   outstanding  ₪8,246.69 = overdue ₪4,871.70 (16)
 *                          + not yet due ₪2,074.99 (6 `sent`)
 *                          + instalments ₪1,300
 *   and 60+ days ₪1,000 (3) is a slice of the overdue sixteen.
 *
 * So the totals never disagreed. They were differently scoped siblings.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  ROLLS_UP_INTO,
  parentOf,
  foldsIntoVisibleParent,
  cardThisBelongsInside,
} from '../rollUp';

const visible = (...ids: string[]) => new Set(ids);

describe('the money family is one card', () => {
  const ALL = visible('cash_revenue_at_risk', 'cash_ar_overdue', 'cash_ar_aging');

  it('folds overdue into everything-outstanding', () => {
    expect(foldsIntoVisibleParent('cash_ar_overdue', ALL)).toBe('cash_revenue_at_risk');
  });

  it('folds the 60-plus slice all the way up when its own parent folded too', () => {
    /*
     * `cash_ar_aging` declares `cash_ar_overdue` as its parent, and that card
     * is itself folded. Without walking the chain the aging card would be
     * attached to something the owner cannot see.
     */
    expect(parentOf('cash_ar_aging')).toBe('cash_ar_overdue');
    expect(foldsIntoVisibleParent('cash_ar_aging', ALL)).toBe('cash_revenue_at_risk');
  });

  it('leaves the broadest card standing', () => {
    expect(foldsIntoVisibleParent('cash_revenue_at_risk', ALL)).toBeNull();
  });

  it('turns three money cards into one', () => {
    const top = [...ALL].filter(id => foldsIntoVisibleParent(id, ALL) === null);

    expect(top).toEqual(['cash_revenue_at_risk']);
  });
});

describe('the people family is one card', () => {
  const ALL = visible(
    'correlated_pipeline_stall',
    'conv_pipeline_stuck',
    'conv_no_next_step',
    'sales_stalled'
  );

  it('folds the three conversation findings into the pattern built from them', () => {
    for (const part of ['conv_pipeline_stuck', 'conv_no_next_step', 'sales_stalled']) {
      expect(foldsIntoVisibleParent(part, ALL)).toBe('correlated_pipeline_stall');
    }
  });

  it('keeps cold leads on its own card', () => {
    /*
     * Deliberate. A cold lead never engaged; the other three are people
     * mid-conversation who stopped. They overlap on this account, which is a
     * fact about the data rather than about what the detectors mean — and
     * `follow_up_new_enquiries` answers cold leads while
     * `rebook_quiet_clients` answers the rest, so folding would put two
     * different hand-offs under one heading.
     */
    expect(parentOf('crm_cold_leads')).toBeNull();
    expect(foldsIntoVisibleParent('crm_cold_leads', visible(...ALL, 'crm_cold_leads'))).toBeNull();
  });
});

describe('a part whose parent is absent stands on its own', () => {
  it('does not fold when the parent did not fire this run', () => {
    /*
     * The alternative is silence: a finding attached to a card that is not on
     * screen is a finding nobody reads. INV-6 in spirit — a part must never
     * disappear because its summary happened not to fire.
     */
    expect(foldsIntoVisibleParent('cash_ar_overdue', visible('cash_ar_overdue'))).toBeNull();
    expect(
      foldsIntoVisibleParent('cash_ar_aging', visible('cash_ar_aging', 'crm_cold_leads'))
    ).toBeNull();
  });

  it('folds to the nearest VISIBLE ancestor, not the nearest declared one', () => {
    /* Overdue absent, outstanding present: aging attaches to outstanding. */
    expect(
      foldsIntoVisibleParent('cash_ar_aging', visible('cash_ar_aging', 'cash_revenue_at_risk'))
    ).toBe('cash_revenue_at_risk');
  });
});

describe('the map itself stays honest', () => {
  it('declares no detector as its own parent', () => {
    for (const [child, parent] of Object.entries(ROLLS_UP_INTO)) {
      expect(child).not.toBe(parent);
    }
  });

  it('terminates on every chain, so a cycle cannot hang the deck', () => {
    for (const child of Object.keys(ROLLS_UP_INTO)) {
      /* Every entry resolves or returns null within the map's own size. */
      expect(() => foldsIntoVisibleParent(child, visible(...Object.values(ROLLS_UP_INTO)))).not.toThrow();
    }
  });

  it('stays small, because every entry hides a card inside another', () => {
    /*
     * Not a style rule. A wrong entry files a real finding under an unrelated
     * heading, where the owner will never look for it. If this needs raising,
     * the entries being added deserve the same scrutiny as these five.
     */
    expect(Object.keys(ROLLS_UP_INTO).length).toBeLessThanOrEqual(8);
  });
});

describe('cards with no money fold on measured overlap', () => {
  const partitioned = (detectorId: string, subsetOf: string | null, money?: string) => ({
    detector_id: detectorId,
    estimated_impact_usd: money ?? null,
    process_parameters: { entity_partition: { subset_of: subsetOf } },
  });

  it('folds a people card whose every contact is already on another', () => {
    /*
     * The people family on the reporting account: four cards, nine distinct
     * people, twenty-four mentions. None of them carries a money figure, so
     * the entity partition is the whole truth about them.
     */
    const seen = visible('conv_no_next_step', 'conv_pipeline_stuck');

    expect(
      cardThisBelongsInside(partitioned('conv_pipeline_stuck', 'conv_no_next_step'), seen)
    ).toBe('conv_no_next_step');
  });

  it('REFUSES to fold a card that carries money, however the ids overlap', () => {
    /*
     * THE TRAP THIS CONDITION EXISTS FOR.
     *
     * `cash_revenue_at_risk` stores the same sixteen invoice ids as
     * `cash_ar_overdue` while its ₪8,246.69 also covers instalments and
     * invoices not yet due. By ids it looks like a subset; by money it is the
     * container. A caption asserting that nesting from ids alone was written
     * earlier today and was false.
     */
    const seen = visible('cash_ar_overdue', 'cash_revenue_at_risk');

    expect(
      cardThisBelongsInside(
        partitioned('cash_revenue_at_risk', 'cash_ar_overdue', '8246.69'),
        seen
      )
    ).toBe(null);
  });

  it('still folds a money card where a human declared the containment', () => {
    const seen = visible('cash_revenue_at_risk', 'cash_ar_overdue');

    expect(
      cardThisBelongsInside(partitioned('cash_ar_overdue', null, '4871.70'), seen)
    ).toBe('cash_revenue_at_risk');
  });

  it('never folds into a parent that is itself folding away', () => {
    /* Otherwise the card lands on something nobody draws, and vanishes. */
    const seen = visible('cash_revenue_at_risk', 'cash_ar_overdue', 'orphan');

    expect(cardThisBelongsInside(partitioned('orphan', 'cash_ar_overdue'), seen)).toBeNull();
  });

  it('does not fold when the named parent is not on screen', () => {
    expect(
      cardThisBelongsInside(partitioned('sales_stalled', 'conv_no_next_step'), visible('sales_stalled'))
    ).toBeNull();
  });
});
