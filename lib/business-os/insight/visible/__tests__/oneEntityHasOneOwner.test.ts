/**
 * An entity named by three cards is still one entity.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE LIVE SHAPE THIS PINS
 *
 * Measured on the reporting account's open deck, 2026-12-04: 23 entities were
 * named by more than one visible card. The plan's verification step 6 recorded
 * 17 when it was written, so the number had grown while every individual card
 * stayed correct.
 *
 *   16 invoices  cash_revenue_at_risk (the summary: everything outstanding)
 *                cash_ar_overdue      (a subset of the same invoices)
 *                cash_ar_aging        (a smaller subset still)
 *    7 contacts  conv_no_next_step, conv_pipeline_stuck, crm_cold_leads,
 *                sales_stalled
 *
 * The money three are the costly ones. Each figure is right on its own; added
 * down the deck they claim ₪10,743.40 against a real ₪4,871.70. No per-detector
 * test can see this, because there is nothing wrong with any one detector. The
 * defect is a property of the SET, which is why it needs a test of the set.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { partitionEntities, collidingEntityCount } from '../entityPartition';
import type { PartitionInput } from '../entityPartition';

/* ── The live deck, reduced to the two families that actually overlap ────── */

/** Three invoices every money card names. */
const SHARED_BY_ALL_THREE = ['50a7624c', 'ebd51a69', 'a14f672c'];
/** Thirteen more the summary shares with the overdue card only. */
const SHARED_WITH_OVERDUE = [
  'b1bfdbfe', 'c000d20b', 'c84b3a82', 'c92bb4f4', 'adb18120',
  '05e1c388', '2c194740', '4cc189a0', '6695d3ff', '6a4d3a05',
  '025e2758', 'ae450be8', 'b02e14ca',
];
const ALL_SIXTEEN = [...SHARED_BY_ALL_THREE, ...SHARED_WITH_OVERDUE];

const CONTACTS_ON_FOUR = ['be64f339', 'c67c5bf5'];
const CONTACTS_ON_THREE = ['0643b276', '96b4cd76', '9ca02fc6', 'f23d8fdb'];
const CONTACT_ON_TWO = ['c452215d'];

/** Scores descending, as the prioritizer ranked them on the live run. */
const liveDeck = (): PartitionInput[] => [
  { detectorId: 'cash_revenue_at_risk', score: 90, entityType: 'invoice', entityIds: ALL_SIXTEEN },
  { detectorId: 'cash_ar_overdue', score: 80, entityType: 'invoice', entityIds: ALL_SIXTEEN },
  { detectorId: 'cash_ar_aging', score: 70, entityType: 'invoice', entityIds: SHARED_BY_ALL_THREE },
  {
    detectorId: 'conv_no_next_step',
    score: 60,
    entityType: 'contact',
    entityIds: [...CONTACTS_ON_FOUR, ...CONTACTS_ON_THREE, ...CONTACT_ON_TWO],
  },
  {
    detectorId: 'conv_pipeline_stuck',
    score: 50,
    entityType: 'contact',
    entityIds: [...CONTACTS_ON_FOUR, ...CONTACTS_ON_THREE],
  },
  {
    detectorId: 'crm_cold_leads',
    score: 40,
    entityType: 'contact',
    entityIds: [...CONTACTS_ON_FOUR, ...CONTACTS_ON_THREE, ...CONTACT_ON_TWO],
  },
  { detectorId: 'sales_stalled', score: 30, entityType: 'contact', entityIds: CONTACTS_ON_FOUR },
];

describe('the live deck', () => {
  it('still has the 23 collisions that were measured on it', () => {
    /*
     * The failing assertion first. This is the number the plan's step 6 wants
     * driven to zero; until a product decision collapses the money three, this
     * test records what it really is rather than what we would like.
     */
    expect(collidingEntityCount(liveDeck())).toBe(23);
  });

  it('gives every invoice exactly one owner, and it is the summary card', () => {
    const facts = partitionEntities(liveDeck());

    expect(facts.get('cash_revenue_at_risk')).toMatchObject({
      entitiesNamed: 16,
      entitiesOwned: 16,
      entitiesBorrowed: 0,
    });
    expect(facts.get('cash_ar_overdue')).toMatchObject({
      entitiesNamed: 16,
      entitiesOwned: 0,
      entitiesBorrowed: 16,
    });
    expect(facts.get('cash_ar_aging')).toMatchObject({
      entitiesNamed: 3,
      entitiesOwned: 0,
      entitiesBorrowed: 3,
    });
  });

  it('names the two money cards whose total is already inside another', () => {
    const facts = partitionEntities(liveDeck());

    /* This is the INV-5 signal a narrator and a renderer need. */
    expect(facts.get('cash_ar_overdue')?.subsetOf).toBe('cash_revenue_at_risk');
    expect(facts.get('cash_ar_aging')?.subsetOf).toBe('cash_revenue_at_risk');
  });

  it('refuses to call any money figure additive, the summary included', () => {
    const facts = partitionEntities(liveDeck());

    /*
     * The summary owns all sixteen, so a naive check of its own borrowings
     * would find none and declare it additive — while two cards beneath it
     * quote the same invoices. Sharing is read in both directions for exactly
     * this case.
     */
    expect(facts.get('cash_revenue_at_risk')?.figureIsAdditive).toBe(false);
    expect(facts.get('cash_revenue_at_risk')?.sharesWith).toEqual(
      expect.arrayContaining(['cash_ar_overdue', 'cash_ar_aging'])
    );
    expect(facts.get('cash_ar_overdue')?.figureIsAdditive).toBe(false);
    expect(facts.get('cash_ar_aging')?.figureIsAdditive).toBe(false);
  });

  it('keeps all seven cards, because ownership is not existence', () => {
    /* INV-6: nothing here may withhold a finding. */
    expect(partitionEntities(liveDeck()).size).toBe(7);
  });

  it('ranks the strongest sharer first, so a reader is pointed at the summary', () => {
    const facts = partitionEntities(liveDeck());

    expect(facts.get('cash_ar_aging')?.sharesWith[0]).toBe('cash_revenue_at_risk');
  });
});

describe('the people family nests entirely inside one card', () => {
  it('reports all three lower contact cards as subsets of the top one', () => {
    const facts = partitionEntities(liveDeck());

    /*
     * Each folds into its NEAREST container, not the broadest one.
     *
     * `conv_no_next_step` names every contact in the family, so nothing is
     * left over for the others to own. But `sales_stalled`'s two contacts sit
     * inside `conv_pipeline_stuck`'s six, and six is a tighter fit than
     * seven — attaching a part to the smallest thing that actually holds it
     * keeps it next to work of the same shape.
     *
     * `crm_cold_leads` names the same seven as `conv_no_next_step`. Equal
     * sets fold one way only, toward the higher-ranked card, so the two can
     * never disappear into each other.
     */
    for (const detectorId of ['conv_pipeline_stuck', 'crm_cold_leads', 'sales_stalled']) {
      expect(facts.get(detectorId)?.entitiesOwned).toBe(0);
    }
    expect(facts.get('conv_pipeline_stuck')?.subsetOf).toBe('conv_no_next_step');
    expect(facts.get('crm_cold_leads')?.subsetOf).toBe('conv_no_next_step');
    expect(facts.get('sales_stalled')?.subsetOf).toBe('conv_pipeline_stuck');
  });

  it('never folds two cards into each other when their sets are identical', () => {
    /*
     * The cycle this would otherwise create: A ⊆ B and B ⊆ A are both true
     * for equal sets, and both cards would vanish into the other.
     */
    const facts = partitionEntities([
      { detectorId: 'higher', score: 90, entityType: 'contact', entityIds: ['a', 'b'] },
      { detectorId: 'lower', score: 10, entityType: 'contact', entityIds: ['b', 'a'] },
    ]);

    expect(facts.get('lower')?.subsetOf).toBe('higher');
    expect(facts.get('higher')?.subsetOf).toBeNull();
  });

  it('is decided by the sets, not by which card scored higher', () => {
    /*
     * THE BUG THIS REPLACED. `subsetOf` was derived from ownership — entities
     * go to the highest-ranked card that names them, and a card owning
     * nothing was called a subset. That made containment depend on SCORE.
     *
     * Live: `conv_no_next_step` holds nine contacts and `conv_pipeline_stuck`
     * six of those same nine, but pipeline-stuck is `critical` and ranked
     * higher, so it claimed its six first and no-next-step was left owning
     * three. Neither looked like a subset and both stayed on screen — the
     * duplication the owner reported, produced by the field meant to catch it.
     */
    const facts = partitionEntities([
      { detectorId: 'small_but_urgent', score: 99, entityType: 'contact', entityIds: ['a', 'b'] },
      { detectorId: 'big_and_quiet', score: 1, entityType: 'contact', entityIds: ['a', 'b', 'c'] },
    ]);

    expect(facts.get('small_but_urgent')?.subsetOf).toBe('big_and_quiet');
    expect(facts.get('big_and_quiet')?.subsetOf).toBeNull();
  });

  it('gives the top contact card every contact it names', () => {
    const facts = partitionEntities(liveDeck());

    expect(facts.get('conv_no_next_step')).toMatchObject({
      entitiesNamed: 7,
      entitiesOwned: 7,
      entitiesBorrowed: 0,
    });
  });
});

describe('a subset is only ever one card deep', () => {
  it('two different owners is an intersection, not a nesting', () => {
    const facts = partitionEntities([
      { detectorId: 'top_a', score: 90, entityType: 'invoice', entityIds: ['i1'] },
      { detectorId: 'top_b', score: 80, entityType: 'invoice', entityIds: ['i2'] },
      { detectorId: 'borrower', score: 10, entityType: 'invoice', entityIds: ['i1', 'i2'] },
    ]);

    expect(facts.get('borrower')?.entitiesBorrowed).toBe(2);
    expect(facts.get('borrower')?.subsetOf).toBeNull();
    expect(facts.get('borrower')?.sharesWith).toEqual(['top_a', 'top_b']);
  });

  it('a card owning anything of its own is not a subset', () => {
    const facts = partitionEntities([
      { detectorId: 'top', score: 90, entityType: 'invoice', entityIds: ['i1'] },
      { detectorId: 'mixed', score: 10, entityType: 'invoice', entityIds: ['i1', 'mine'] },
    ]);

    expect(facts.get('mixed')?.entitiesOwned).toBe(1);
    expect(facts.get('mixed')?.subsetOf).toBeNull();
    expect(facts.get('mixed')?.figureIsAdditive).toBe(false);
  });
});

describe('entity types are separate namespaces', () => {
  it('an invoice and a contact sharing an id do not collide', () => {
    /*
     * Not hypothetical in the other direction: one namespace would invent an
     * overlap between the money deck and the people deck, and two detectors
     * have historically written ids that were not uuids at all.
     */
    const deck: PartitionInput[] = [
      { detectorId: 'money', score: 90, entityType: 'invoice', entityIds: ['same-id'] },
      { detectorId: 'people', score: 80, entityType: 'contact', entityIds: ['same-id'] },
    ];

    expect(collidingEntityCount(deck)).toBe(0);
    const facts = partitionEntities(deck);
    expect(facts.get('money')?.figureIsAdditive).toBe(true);
    expect(facts.get('people')?.figureIsAdditive).toBe(true);
    expect(facts.get('people')?.entitiesOwned).toBe(1);
  });

  it('two unlabelled cards are compared, which is the conservative direction', () => {
    const deck: PartitionInput[] = [
      { detectorId: 'a', score: 90, entityIds: ['x'] },
      { detectorId: 'b', score: 80, entityIds: ['x'] },
    ];

    expect(collidingEntityCount(deck)).toBe(1);
    expect(partitionEntities(deck).get('b')?.subsetOf).toBe('a');
  });
});

describe('the partition is stable', () => {
  it('the same set in any order produces the same owners', () => {
    const forward = partitionEntities(liveDeck());
    const shuffled = partitionEntities([...liveDeck()].reverse());

    for (const [detectorId, facts] of forward) {
      expect(shuffled.get(detectorId)).toEqual(facts);
    }
  });

  it('a score tie breaks on detector id rather than arrival order', () => {
    /*
     * Without a deterministic tiebreak the same deck would hand the entity to
     * a different card on alternate nights, and both cards would restate
     * themselves every run for a change nobody made.
     */
    const a: PartitionInput = { detectorId: 'aaa', score: 50, entityType: 'x', entityIds: ['e'] };
    const b: PartitionInput = { detectorId: 'bbb', score: 50, entityType: 'x', entityIds: ['e'] };

    expect(partitionEntities([a, b]).get('aaa')?.entitiesOwned).toBe(1);
    expect(partitionEntities([b, a]).get('aaa')?.entitiesOwned).toBe(1);
    expect(partitionEntities([b, a]).get('bbb')?.entitiesOwned).toBe(0);
  });
});

describe('ids are compared as the database stores them', () => {
  it('case and surrounding space do not make a second entity', () => {
    const deck: PartitionInput[] = [
      { detectorId: 'top', score: 90, entityType: 'invoice', entityIds: ['ABC-1'] },
      { detectorId: 'other', score: 10, entityType: 'invoice', entityIds: ['  abc-1 '] },
    ];

    expect(collidingEntityCount(deck)).toBe(1);
    expect(partitionEntities(deck).get('other')?.subsetOf).toBe('top');
  });

  it('a repeated id inside one card is one entity, not two', () => {
    const facts = partitionEntities([
      { detectorId: 'solo', score: 90, entityType: 'invoice', entityIds: ['i1', 'i1', 'i1'] },
    ]);

    expect(facts.get('solo')?.entitiesNamed).toBe(1);
    expect(facts.get('solo')?.entitiesOwned).toBe(1);
  });

  it('blank and non-string ids are discarded, not counted', () => {
    const facts = partitionEntities([
      {
        detectorId: 'messy',
        score: 90,
        entityType: 'invoice',
        entityIds: ['i1', '', '   ', null as unknown as string, 7 as unknown as string],
      },
    ]);

    expect(facts.get('messy')?.entitiesNamed).toBe(1);
  });
});

describe('a card with nothing to partition', () => {
  it('names no entities, owns none, and is not a subset of anything', () => {
    const facts = partitionEntities([
      { detectorId: 'figure_only', score: 90, entityType: 'invoice' },
      { detectorId: 'empty_list', score: 80, entityType: 'invoice', entityIds: [] },
    ]);

    for (const id of ['figure_only', 'empty_list']) {
      expect(facts.get(id)).toMatchObject({
        entitiesNamed: 0,
        entitiesOwned: 0,
        entitiesBorrowed: 0,
        sharesWith: [],
        subsetOf: null,
        /*
         * Additive is right here. A card naming no entities cannot be
         * double-counting any, so nothing stops its figure being added.
         */
        figureIsAdditive: true,
      });
    }
  });

  it('an empty set partitions to an empty map', () => {
    expect(partitionEntities([]).size).toBe(0);
    expect(collidingEntityCount([])).toBe(0);
  });
});
