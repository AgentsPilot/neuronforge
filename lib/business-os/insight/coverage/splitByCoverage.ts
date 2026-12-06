/**
 * Split a finding's items into what an agent is handling and what is not.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SENTENCE THIS EXISTS TO PRODUCE
 *
 * On the reporting account: 16 overdue invoices worth ₪4,872, and the card said
 * all sixteen were the owner's problem. Fourteen were inside the invoice
 * chaser's 7-to-60-day window. The two that genuinely needed a person were at
 * days 61 and 68 — precisely the two past the agent's reach — and nothing said
 * so.
 *
 *   ₪600, two invoices need you.
 *   Your chaser runs days 7 to 60. These two are past day 60.
 *   ₪4,272 across 14 invoices is being chased.
 *
 * That is two domains in one conclusion, which is the point of the whole
 * exercise. Neither money nor automation can say it alone.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOTHING IS HIDDEN. THE BANDS PARTITION.
 *
 * `gaps/coverage.ts` states the rule and it holds here: "the answer is not to
 * hide a gap because an agent exists. It is a hand-off, and both directions
 * matter equally." Every item lands in exactly one band and the bands sum to
 * the input — asserted, because a split that quietly drops an item is worse
 * than no split, and suppression has a second trap: the automation queue is
 * built from the same `findGaps` call, so hiding an item hides it from the
 * thing that was meant to act on it.
 *
 * ⚠️ `affectedCount` MUST BECOME THE UNCOVERED COUNT at the call site. It feeds
 * both the card title and `restateIfChanged`, so leaving it at 16 while the
 * card says 2 makes the card lie in the other direction.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PURE, AND THE COVERAGE RULE IS NOT RESTATED HERE
 *
 * `coveredByAgent` lives in `gaps/coverage.ts`, which imports the agent
 * repository — so importing it would make this module impure. Reimplementing
 * it would duplicate a rule, which is the mistake this codebase has already
 * paid for twice (two cooldown implementations, two automation-id unions).
 *
 * Instead the caller resolves the day from the map it already holds and passes
 * it in. The only thing left here is the comparison, and the three refusals
 * around it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/coverage/splitByCoverage
 */

/** One thing a finding is about, with enough to place it in time and money. */
export interface CoverableItem {
  id: string;
  /**
   * How long it has been the kind of stuck this finding reports — days overdue
   * for an invoice, days since a quote went out.
   *
   * An unreadable age is NOT covered. An item we cannot place in time is one we
   * must not hide, which is the same direction `coveredByAgent` takes.
   */
  ageDays: number;
  amount?: number | null;
  currency?: string | null;
}

/** Money in one currency. There is never a total across these. */
export interface BandMoney {
  currency: string;
  amount: number;
  items: number;
}

export interface CoverageBand {
  items: CoverableItem[];
  /** How many. Always `items.length`; named so a caller cannot read the wrong one. */
  count: number;
  /** One line per currency, sorted by amount. Never summed together. */
  byCurrency: BandMoney[];
  /**
   * Items whose amount or currency could not be read. Counted, kept in
   * `items`, and excluded from `byCurrency` — never folded into a currency and
   * never treated as zero.
   */
  unreadableMoney: number;
}

export interface CoverageSplit {
  /** Nothing is going to act on these. The owner's, and the card's subject. */
  needsYou: CoverageBand;
  /** An agent will reach these again. Named, not hidden. */
  beingChased: CoverageBand;
  /**
   * The agent's last day, when an agent covers this work at all.
   *
   * Read from the owner's OWN `stop_after_days` upstream, never a constant —
   * which is what lets the card say "day 60" and be right about it.
   */
  coveredToDay: number | null;
  /**
   * The subset of `needsYou` an agent USED to hold and has now passed.
   *
   * Separate from "nothing covers this", because the two want different
   * sentences. "Your chaser stops at day 60 and these are past it" is a
   * different thing to tell an owner than "nothing is chasing these at all",
   * and conflating them reads as if the agent were missing or broken.
   */
  pastTheAgent: CoverableItem[];
}

const EMPTY_BAND: CoverageBand = { items: [], count: 0, byCurrency: [], unreadableMoney: 0 };

/** Three letters A-Z, or it is not a currency. Never assumed to be USD. */
const CURRENCY = /^[A-Z]{3}$/;

function band(items: CoverableItem[]): CoverageBand {
  if (items.length === 0) return { ...EMPTY_BAND };

  const buckets = new Map<string, { amount: number; items: number }>();
  let unreadableMoney = 0;

  for (const item of items) {
    const code = typeof item.currency === 'string' ? item.currency.trim().toUpperCase() : '';
    /*
     * Null is rejected BEFORE Number, because `Number(null)` is 0 and 0 is
     * finite — the guard that looks obviously right turns an absent amount into
     * a real zero.
     */
    const hasAmount = item.amount !== null && item.amount !== undefined;
    const amount = hasAmount ? Number(item.amount) : NaN;

    if (!CURRENCY.test(code) || !Number.isFinite(amount)) {
      unreadableMoney++;
      continue;
    }

    const bucket = buckets.get(code) ?? { amount: 0, items: 0 };
    bucket.amount += amount;
    bucket.items += 1;
    buckets.set(code, bucket);
  }

  return {
    items,
    count: items.length,
    byCurrency: [...buckets.entries()]
      .map(([currency, bucket]) => ({
        currency,
        amount: Math.round(bucket.amount * 100) / 100,
        items: bucket.items,
      }))
      .sort((a, b) => b.amount - a.amount),
    unreadableMoney,
  };
}

/**
 * Place every item on one side of the hand-off.
 *
 * `coveredToDay` is null when nothing covers this work — in which case every
 * item needs the owner, and `pastTheAgent` is empty because there is no agent
 * to have passed.
 */
export function splitByCoverage(
  items: CoverableItem[],
  coveredToDay: number | null
): CoverageSplit {
  const all = items ?? [];

  /* No agent: all of it is the owner's, and none of it is "past" anything. */
  if (coveredToDay === null || !Number.isFinite(coveredToDay)) {
    return {
      needsYou: band(all),
      beingChased: { ...EMPTY_BAND },
      coveredToDay: null,
      pastTheAgent: [],
    };
  }

  const needsYou: CoverableItem[] = [];
  const beingChased: CoverableItem[] = [];
  const pastTheAgent: CoverableItem[] = [];

  for (const item of all) {
    /*
     * An age we cannot read is the owner's, and is NOT reported as past the
     * agent — we do not know that it is. Saying "your chaser stopped at day 60"
     * about an item with no readable age would be inventing the reason.
     */
    if (!Number.isFinite(item.ageDays)) {
      needsYou.push(item);
      continue;
    }

    /*
     * Younger than the agent's start is still covered: the agent reaches it
     * later. Only past its LAST day is it the owner's again. Same rule as
     * `coveredByAgent`, with the day passed in rather than looked up.
     */
    if (item.ageDays <= coveredToDay) {
      beingChased.push(item);
      continue;
    }

    needsYou.push(item);
    pastTheAgent.push(item);
  }

  return {
    needsYou: band(needsYou),
    beingChased: band(beingChased),
    coveredToDay,
    pastTheAgent,
  };
}
