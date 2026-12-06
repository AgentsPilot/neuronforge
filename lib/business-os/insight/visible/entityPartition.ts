/**
 * Who owns an entity, when several cards name it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE COMPLAINT THIS ANSWERS
 *
 * The owner of the reporting account looked at My Advisor and said: "We have
 * many duplicated cards of the same nature and I do not know if they are old
 * or current."
 *
 * Nothing was duplicated. Measured on the live deck, every open row was a
 * distinct detector, every row had been refreshed within two hours, and no
 * `affected_entity_ids` array contained a repeat. What the owner was seeing was
 * OVERLAP: 23 entities named by more than one visible card at once.
 *
 *   16 invoices on 3 money cards    cash_ar_overdue, cash_revenue_at_risk,
 *                                   cash_ar_aging
 *    8 people  on 4 contact cards   conv_no_next_step, conv_pipeline_stuck,
 *                                   crm_cold_leads, sales_stalled
 *
 * The money case is INV-5, and it is the expensive one. `cash_revenue_at_risk`
 * is a SUMMARY: everything outstanding, of all three kinds. The other two are
 * SUBSETS of the same invoices. All three are shown side by side with a figure
 * each, so an owner who reads down the deck and adds up what they are owed
 * arrives at ₪10,743.40 against a real ₪4,871.70. Each figure is individually
 * correct, which is exactly why no detector test could catch it: the defect
 * lives in the SET, not in any one card.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS DOES NOT DELETE A CARD
 *
 * The obvious fix is to drop the subset cards. Two rules forbid it.
 *
 * INV-6: a card closes only when a person closed it or the condition was
 * evaluated and found false. A card withheld here is a card the run did not
 * mention, and "not mentioned" is not evidence of falsehood: the next sweep
 * would resolve a finding that is still true.
 *
 * And the findings are not the same finding. "Owed and aging past 60 days" is
 * a different thing to know than "everything outstanding", even about one
 * invoice. Suppression would answer a presentation problem by destroying
 * information.
 *
 * So this module decides OWNERSHIP, not existence. Every card still appears.
 * Each entity gets exactly one owner, and every other card naming it learns
 * that it is holding a borrowed entity, which is what lets a narrator and a
 * renderer stop presenting two figures as if they could be added.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PURE, AND ZERO IMPORTS BEYOND ITS OWN TYPES
 *
 * Same discipline as `bookingStatus.ts`, `funnelGap.ts` and `journeyGapKinds.ts`:
 * no clock, no database, no logger. A partition of a set is arithmetic, it is
 * the kind of thing that must be testable without a Supabase stub, and it has
 * to be importable from a client component to render the result.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** The shape this needs from a prioritized detection. Deliberately minimal. */
export interface PartitionInput {
  detectorId: string;
  /** Rank within the visible set. Higher wins an entity. */
  score: number;
  entityType?: string;
  entityIds?: string[];
}

/**
 * What one card learns about its place in the visible set.
 *
 * Every count here is a count of entities THIS card named. Nothing is inferred
 * about entities it did not name.
 */
export interface PartitionFacts {
  /** Distinct entities this card names. */
  entitiesNamed: number;
  /** Of those, the ones no higher-ranked card also named. */
  entitiesOwned: number;
  /** Of those, the ones a higher-ranked card already claimed. */
  entitiesBorrowed: number;
  /**
   * Other visible cards sharing at least one entity with this one, ranked
   * first. Empty means this card stands alone and its figure is additive.
   */
  sharesWith: string[];
  /**
   * Set when EVERY entity this card names is owned by one single other card.
   * That is true nesting, and it is the INV-5 signal: this card's money is
   * already inside that card's total and the two may never be added.
   *
   * Null when the card owns something of its own, even if it also borrows.
   * A partial overlap is not a subset, and claiming it were would be a second
   * wrong statement in place of the first.
   */
  subsetOf: string | null;
  /**
   * True when no entity of this card is named anywhere else in the set.
   * The only state in which a reader may add this card's figure to another's.
   */
  figureIsAdditive: boolean;
}

/**
 * Lowercased, trimmed, non-empty ids, deduplicated, order preserved.
 *
 * Postgres `uuid[]` round-trips in canonical lowercase, but a detector builds
 * this array in TypeScript from whatever its own query returned, and two of
 * them have historically written strings that were not uuids at all. Comparing
 * raw would let one card's `ABC` and another's `abc` be two entities.
 */
function normaliseIds(ids: string[] | undefined): string[] {
  if (!Array.isArray(ids)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim().toLowerCase();
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Rank the set the way a reader sees it, then let the top card claim first.
 *
 * Ties break on `detectorId` so the partition is STABLE: the same set must
 * produce the same owner on every run, or a card would gain and lose the same
 * entity on alternate nights and restate itself each time.
 */
function rankedForClaiming(cards: PartitionInput[]): PartitionInput[] {
  return [...cards].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.detectorId < b.detectorId ? -1 : a.detectorId > b.detectorId ? 1 : 0;
  });
}

/**
 * Partition the visible set's entities across its cards.
 *
 * Entities are only ever compared WITHIN one `entityType`. An invoice id and a
 * contact id cannot collide, and treating them as one namespace would invent an
 * overlap between the money deck and the people deck. A card with no
 * `entityType` is partitioned under the empty namespace, alongside others like
 * it, which is the conservative reading: it is better to report an overlap
 * between two unlabelled cards than to miss one.
 */

/**
 * The card whose entity set CONTAINS this one's, or null.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SET INCLUSION, NOT RANK. THE FIRST VERSION CONFUSED THE TWO.
 *
 * `subsetOf` was derived from ownership: entities are claimed by the
 * highest-ranked card that names them, and a card was a subset when it owned
 * nothing. That makes containment depend on SCORE, which has nothing to do
 * with it.
 *
 * Live consequence: `conv_no_next_step` names nine contacts and
 * `conv_pipeline_stuck` six of those same nine, but pipeline-stuck is
 * `critical` and ranks higher, so it claimed its six first and no-next-step
 * was left "owning" three. Neither looked like a subset of the other and both
 * stayed on screen — the duplication the owner reported, produced by the very
 * field meant to detect it.
 *
 * Containment is a property of the sets. A ⊆ B makes A a part of B whatever
 * either scored.
 *
 * TIES CANNOT FOLD BOTH WAYS. With identical sets, only the lower-ranked card
 * folds, so two cards never disappear into each other. The smallest strict
 * container wins, which keeps a part attached to the nearest thing that holds
 * it rather than to the broadest.
 */
function containerOf(card: PartitionInput, ranked: PartitionInput[]): string | null {
  const ns = card.entityType ?? '';
  const mine = normaliseIds(card.entityIds);
  if (mine.length === 0) return null;

  let best: { id: string; size: number } | null = null;

  for (const other of ranked) {
    if (other.detectorId === card.detectorId) continue;
    if ((other.entityType ?? '') !== ns) continue;

    const theirs = new Set(normaliseIds(other.entityIds));
    if (theirs.size === 0) continue;
    if (!mine.every(id => theirs.has(id))) continue;

    /*
     * Equal sets: only the lower-ranked one folds. `ranked` is score
     * descending with a stable id tiebreak, so "appears before me" is the
     * whole test and it can never be mutual.
     */
    if (theirs.size === mine.length) {
      const meAt = ranked.findIndex(r => r.detectorId === card.detectorId);
      const themAt = ranked.findIndex(r => r.detectorId === other.detectorId);
      if (themAt > meAt) continue;
    }

    if (best === null || theirs.size < best.size) {
      best = { id: other.detectorId, size: theirs.size };
    }
  }

  return best?.id ?? null;
}

export function partitionEntities(cards: PartitionInput[]): Map<string, PartitionFacts> {
  const facts = new Map<string, PartitionFacts>();
  /** `${entityType}\u0000${id}` -> the detectorId that claimed it first. */
  const owner = new Map<string, string>();
  const ranked = rankedForClaiming(cards);

  /* Pass one: the ranked order claims. */
  for (const card of ranked) {
    const ns = card.entityType ?? '';
    for (const id of normaliseIds(card.entityIds)) {
      const key = `${ns}\u0000${id}`;
      if (!owner.has(key)) owner.set(key, card.detectorId);
    }
  }

  /* Pass two: every card reads back what it owns and what it borrowed. */
  for (const card of ranked) {
    const ns = card.entityType ?? '';
    const ids = normaliseIds(card.entityIds);
    let owned = 0;
    const ownersOfBorrowed = new Set<string>();
    /* Ranked order, deduplicated: the reader sees the strongest sharer first. */
    const sharers: string[] = [];
    const seenSharer = new Set<string>();

    for (const id of ids) {
      const key = `${ns}\u0000${id}`;
      const holder = owner.get(key);
      if (holder === card.detectorId) {
        owned += 1;
      } else if (holder !== undefined) {
        ownersOfBorrowed.add(holder);
      }
    }

    /*
     * Who else names any of my entities — in both directions.
     *
     * The holder of an entity I borrowed is one direction. The other is a
     * LOWER-ranked card that borrowed from me: it shares an entity with me
     * just as truly, and a summary card that only looked at its own borrowings
     * would report `sharesWith: []` and read as additive while two subset
     * cards sat beneath it quoting the same invoices. That is the exact
     * direction of the live defect, so it is the one worth stating twice.
     */
    for (const other of ranked) {
      if (other.detectorId === card.detectorId) continue;
      if ((other.entityType ?? '') !== ns) continue;
      if (seenSharer.has(other.detectorId)) continue;
      const otherIds = new Set(normaliseIds(other.entityIds));
      if (ids.some(id => otherIds.has(id))) {
        seenSharer.add(other.detectorId);
        sharers.push(other.detectorId);
      }
    }

    const borrowed = ids.length - owned;

    facts.set(card.detectorId, {
      entitiesNamed: ids.length,
      entitiesOwned: owned,
      entitiesBorrowed: borrowed,
      sharesWith: sharers,
      /*
       * A subset only when I own NOTHING and everything I hold came from one
       * single card. Two sources is an intersection, not a nesting.
       */
      subsetOf: containerOf(card, ranked),
      figureIsAdditive: sharers.length === 0,
    });
  }

  return facts;
}

/**
 * The verification query from the plan, as a function.
 *
 * Plan step 6: unnest `affected_entity_ids` over visible rows, group, having
 * count > 1, expect zero rows. This answers the same question in memory so a
 * test can assert it without the live database, and so the cron can log the
 * figure each run instead of waiting for an owner to notice.
 *
 * Returns the number of entities named by more than one card in the set.
 */
export function collidingEntityCount(cards: PartitionInput[]): number {
  const seenIn = new Map<string, Set<string>>();
  for (const card of cards) {
    const ns = card.entityType ?? '';
    for (const id of normaliseIds(card.entityIds)) {
      const key = `${ns}\u0000${id}`;
      const holders = seenIn.get(key) ?? new Set<string>();
      holders.add(card.detectorId);
      seenIn.set(key, holders);
    }
  }
  let colliding = 0;
  for (const holders of seenIn.values()) if (holders.size > 1) colliding += 1;
  return colliding;
}
