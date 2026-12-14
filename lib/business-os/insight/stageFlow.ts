/**
 * How many people actually moved from one stage to the next.
 *
 * The funnel map used to divide one stage's CURRENT HEADCOUNT by the next
 * stage's current headcount and call the result a conversion rate. That is a
 * ratio of two queue lengths, not a flow, and it reports the wrong thing in
 * both directions:
 *
 *   Lead 20 · Consultation 3 · Active 2 · Past client 40
 *
 * Every one of those forty passed through the first gap, and the map called it
 * "17 dropped off" — because seventeen people are still sitting in Lead. Run it
 * the other way and a business where nothing ever completes, so everyone piles
 * up in Active, reads as healthy. A stall looks like health and speed looks like
 * a leak.
 *
 * What a funnel actually asks is a COHORT question: of the people who reached
 * this stage, how many went further? That needs history.
 *
 * ── WHERE THAT HISTORY ACTUALLY IS ──────────────────────────────────────────
 *
 * It was read from `crm_activities` rows of type `stage_changed`, on the belief
 * that "every stage change writes one". Only one code path ever did: the manual
 * contact edit in `app/api/crm/contacts/[id]/route.ts`. A stage moved by a
 * payment, an accepted proposal, a booking or an automation wrote nothing, so
 * the table held fourteen rows across the whole platform and none newer than
 * five weeks — and with no cohort to read, every funnel on every account fell
 * back to comparing the two queue lengths this module was written to stop
 * comparing. The fallback was assumed to be silence; it was not.
 *
 * `business_events` is the real record. `trg_contact_events` (migration
 * 20261006c) writes `contact.created` and `contact.stage_changed` from a
 * database trigger, so it catches every path by construction, including the
 * manual one. `parseStageMoveFromEvent` reads that shape; `parseStageMove`
 * stays for the activity rows that already exist.
 *
 * Pure and dependency-free so the detector and the dashboard can share one
 * implementation. Two answers to the same question would eventually disagree,
 * and the map contradicting the insight card about the same funnel is the exact
 * class of bug this module has already shipped once.
 */

/** A single recorded stage movement. */
export interface StageMove {
  contactId: string;
  from: string | null;
  to: string | null;
  /** Epoch milliseconds. */
  at: number;
}

/** What happened to everyone who reached one stage. */
export interface StageFlow {
  stageKey: string;
  /** People who arrived at this stage inside the window and have had time to move. */
  arrived: number;
  /** How many of those went on to any later stage. */
  movedOn: number;
  /** The ones still sitting here. `arrived - movedOn`, and real people. */
  stuck: number;
  /** Their contact ids, so a card can name them. */
  stuckIds: string[];
}

/** A stage's place in the pipeline, and whether it is somewhere good. */
export interface StageRank {
  stageKey: string;
  /** `crm_pipeline_stages.position` — later means further along. */
  position: number;
  /** `stage_type`. A move into a lost/archived stage is not progress. */
  type?: string | null;
}

/**
 * Ending up in one of these is not having moved forward.
 *
 * `past_client` belongs here even though it is usually the LAST position in the
 * pipeline, which is what kept it out: by position alone a move into it is
 * forward, so a lead marked Inactive read as a lead who had progressed, and a
 * business losing everyone at the top of its funnel showed a healthy connector
 * there. Churn is not throughput.
 *
 * This only decides what counts as progress OUT of a stage. Whether a stage is
 * somewhere a cohort should be judged leaving at all is a different question —
 * see `TERMINAL_STAGE_TYPES`, which is what stops "nobody became a past client"
 * being reported as a leak.
 */
const DEAD_END_TYPES = new Set(['lost', 'archived', 'past_client']);

/**
 * Stages where stopping is the correct outcome, so no cohort leaving them is
 * worth judging.
 *
 * Read by TYPE, never by key: stage keys are invented per business by
 * onboarding — `family_enrolled`, `retained` — and cannot be listed. Someone who
 * reached "past client" and stayed there has completed the journey, and
 * reporting them as a drop-off would make every finished customer a problem.
 *
 * `client` is on the list for the same reason read forward: an active client who
 * has not yet become a past client is the outcome the whole funnel is for. The
 * connector out of that stage must never go red for it.
 *
 * Lives here rather than in either caller because the detector and the funnel
 * map must agree about which stages are ends. Two lists would eventually
 * diverge, and the card naming a stage the diagram had drawn green is the exact
 * class of bug this module exists to prevent.
 */
export const TERMINAL_STAGE_TYPES = new Set(['past_client', 'lost', 'archived', 'client']);

export interface StageFlowOptions {
  /** Now, in epoch ms. Passed in rather than read, so this stays pure. */
  now: number;
  /**
   * The pipeline's own order, so progress can mean FORWARD.
   *
   * Without it, "moved on" means only "left the stage" — and someone who went
   * from Consultation straight to Lost would count as having progressed,
   * making a business that loses people look like one with throughput. The
   * stages are ordered per business by onboarding, so the order has to be
   * passed in rather than assumed.
   *
   * Omit it and movement alone counts, which is the honest fallback when the
   * caller has no ordering to offer.
   */
  ranks?: StageRank[];
  /**
   * How long someone must have been at a stage before not moving means
   * anything. Without it, everyone who arrived yesterday counts as stuck and
   * the stage nearest the top always looks like the worst leak.
   */
  settleDays?: number;
  /** How far back to gather arrivals. */
  windowDays?: number;
}

const DEFAULT_SETTLE_DAYS = 7;
const DEFAULT_WINDOW_DAYS = 60;
const DAY = 86_400_000;

/**
 * Fold recorded movements into one row per stage.
 *
 * Arrival is the FIRST time a contact reached a stage: someone who moved back
 * and forth has still only reached it once, and counting both would inflate the
 * denominator and make the stage look better than it is.
 */
export function computeStageFlow(moves: StageMove[], options: StageFlowOptions): StageFlow[] {
  const settleDays = options.settleDays ?? DEFAULT_SETTLE_DAYS;
  const windowDays = options.windowDays ?? DEFAULT_WINDOW_DAYS;

  const windowStart = options.now - windowDays * DAY;
  const settledBefore = options.now - settleDays * DAY;

  /*
   * Ordering is used only when it actually orders something.
   *
   * A pipeline whose stages all carry position 0 — unset, or never migrated —
   * would otherwise make `destination.position > origin.position` false for
   * every move, so NOTHING would count as progress and every stage would report
   * its whole cohort as stuck. That is a silent, total failure dressed as a
   * finding, and it is the shape of bug this module keeps producing: a lookup
   * that comes back empty and a calculation that carries on regardless.
   *
   * With no usable ordering, fall back to "any movement counts" — the same
   * honest default as supplying no ranks at all.
   */
  const usableRanks = options.ranks ?? [];
  const distinctPositions = new Set(usableRanks.map(r => r.position)).size;
  const rankOf =
    distinctPositions > 1 ? new Map(usableRanks.map(r => [r.stageKey, r])) : new Map<string, StageRank>();

  /**
   * Whether leaving `from` for `to` counts as getting further.
   *
   * With no ordering supplied, any movement counts — the caller has told us
   * nothing better. With ordering, the destination must be later in the
   * pipeline and must not be a dead end: someone marked Lost has left the
   * stage, but reporting that as progress would make losing people look like
   * throughput, and the connector above them would turn green for it.
   */
  const isProgress = (from: string, to: string | null): boolean => {
    if (!to) return false;
    if (rankOf.size === 0) return true;

    const destination = rankOf.get(to);
    const origin = rankOf.get(from);
    if (!destination || !origin) return true; // Unknown stage: do not penalise.

    if (DEAD_END_TYPES.has(String(destination.type ?? ''))) return false;
    return destination.position > origin.position;
  };

  /** Everyone who got FURTHER than a given stage. */
  const leftStage = new Map<string, Set<string>>();
  for (const move of moves) {
    if (!move.from) continue;
    if (!isProgress(move.from, move.to)) continue;
    if (!leftStage.has(move.from)) leftStage.set(move.from, new Set());
    leftStage.get(move.from)!.add(move.contactId);
  }

  /** First arrival per contact per stage. */
  const arrivals = new Map<string, Map<string, number>>();
  for (const move of moves) {
    if (!move.to) continue;
    if (move.at < windowStart) continue;
    if (!arrivals.has(move.to)) arrivals.set(move.to, new Map());
    const byContact = arrivals.get(move.to)!;
    if (!byContact.has(move.contactId)) byContact.set(move.contactId, move.at);
  }

  const flows: StageFlow[] = [];

  for (const [stageKey, byContact] of arrivals) {
    const settled = [...byContact.entries()].filter(([, at]) => at <= settledBefore);
    if (settled.length === 0) continue;

    const movedOnSet = leftStage.get(stageKey) ?? new Set<string>();
    const stuckIds = settled.filter(([id]) => !movedOnSet.has(id)).map(([id]) => id);

    flows.push({
      stageKey,
      arrived: settled.length,
      movedOn: settled.length - stuckIds.length,
      stuck: stuckIds.length,
      stuckIds,
    });
  }

  return flows;
}

/**
 * Pull a stage movement out of a `crm_activities` row.
 *
 * The from/to pair lives inside `description` as a JSON string — the CRM writes
 * it there rather than in columns of its own. Anything that does not parse, or
 * carries no stage change, is skipped rather than guessed at: a malformed row
 * must not become a phantom member of a cohort and quietly shift a percentage.
 */
export function parseStageMove(row: {
  contact_id?: unknown;
  description?: unknown;
  activity_date?: unknown;
}): StageMove | null {
  const contactId = row.contact_id ? String(row.contact_id) : '';
  const at = Date.parse(String(row.activity_date ?? ''));
  if (!contactId || Number.isNaN(at)) return null;

  try {
    const parsed = JSON.parse(String(row.description ?? '')) as {
      changes?: { stage?: { from?: unknown; to?: unknown } };
    };
    const stage = parsed?.changes?.stage;
    if (!stage) return null;

    const from = stage.from ? String(stage.from) : null;
    const to = stage.to ? String(stage.to) : null;
    if (!from && !to) return null;

    return { contactId, from, to, at };
  } catch {
    return null;
  }
}

/**
 * Pull a stage movement out of a `business_events` row.
 *
 * The trigger-written twin of `parseStageMove`, and the one that sees the whole
 * picture — see the note at the top of this file about where the history is.
 *
 * Two event types, because a cohort needs both halves. `contact.stage_changed`
 * is someone moving; `contact.created` is someone ARRIVING at the stage they
 * were filed under, which is the only record that a lead typed in by hand or
 * captured by a form ever reached the first stage at all. Without it the top of
 * the funnel has movements out and no arrivals in, so its denominator is zero
 * and the stage every business cares most about is the one that can never be
 * judged. A creation carries no `from`, which `computeStageFlow` already
 * handles: it counts as an arrival and never as progress out of anywhere.
 *
 * ── A DELETED CONTACT LEAVES THE COHORT ─────────────────────────────────────
 *
 * The trigger writes the contact's id to both `contact_id` and `entity_id`, and
 * a foreign key nulls the first when the contact is deleted while `entity_id`
 * keeps the value. Reading `contact_id ?? entity_id` therefore looks like
 * harmless robustness and is not: it readmits people who no longer exist, and
 * since a deleted contact can never record another move, every one of them is
 * counted as permanently stuck.
 *
 * Measured on a live account the moment this was first wired up: six of twelve
 * arrivals belonged to deleted rows, and the map went from claiming five people
 * had dropped off to claiming eight. The aging panel under it counts only live
 * contacts, so the connector and its own drill-down disagreed again, which is
 * the fault this whole module exists to prevent.
 *
 * So `contact_id` alone. The null IS the signal, not a gap to paper over.
 */
export function parseStageMoveFromEvent(row: {
  event_type?: unknown;
  contact_id?: unknown;
  metadata?: unknown;
  created_at?: unknown;
}): StageMove | null {
  const contactId = String(row.contact_id ?? '');
  const at = Date.parse(String(row.created_at ?? ''));
  if (!contactId || Number.isNaN(at)) return null;

  const metadata = (row.metadata ?? {}) as Record<string, unknown>;

  switch (String(row.event_type ?? '')) {
    case 'contact.created': {
      const to = metadata.stage ? String(metadata.stage) : null;
      return to ? { contactId, from: null, to, at } : null;
    }
    case 'contact.stage_changed': {
      const from = metadata.from_stage ? String(metadata.from_stage) : null;
      const to = metadata.to_stage ? String(metadata.to_stage) : null;
      if (!from && !to) return null;
      return { contactId, from, to, at };
    }
    default:
      return null;
  }
}

/* ───────────────────────────────────────────────────────────────────────────
 * THE CUSTOMER JOURNEY CARD (pipeline diagram redesign, 2026-12)
 *
 * Everything below is additive. `computeStageFlow` above still answers the
 * detector's cohort question unchanged; these answer the card's questions, and
 * they exist because the card used to answer two of them from two different
 * sets of people:
 *
 *   · the "6 dropped off" title came from the cohort (`stuck`), which also
 *     counts people who have since moved to Lost or gone backwards, and so are
 *     no longer standing in the stage at all;
 *   · the wait buckets under it came from the stage census, which also counts
 *     the person who arrived six days ago and is not stuck yet.
 *
 * So the title said 6 and the buckets summed to 7. Here every figure a card
 * shows is computed over ONE list of contacts, and the tests hold the sums.
 * ─────────────────────────────────────────────────────────────────────────── */

/** Wait buckets, in days. 14 is `conv_pipeline_stuck`'s own threshold. */
export const WAIT_STUCK_DAYS = 14;
export const WAIT_LONG_DAYS = 30;

/** Below this a person in the first stage is "just arrived", not "has not booked". */
export const JOURNEY_SETTLE_DAYS = 7;

/**
 * The calendar date (`YYYY-MM-DD`) of an instant on the owner's clock.
 *
 * `null` or an unknown zone reads UTC: `user_preferences.timezone` is the only
 * authority for the clock, and NULL means "not asked", which must not be
 * dressed up as a local day.
 */
export function dayKeyInZone(ms: number, timeZone: string | null | undefined): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ms));
  try {
    return format(timeZone || 'UTC');
  } catch {
    return format('UTC');
  }
}

/**
 * Whole CALENDAR days between entering a stage and today, on the owner's clock.
 *
 * Was `floor((now - entered) / 24h)`, elapsed hours in UTC. Someone who
 * arrived at 23:00 yesterday read as 0 days at 10:00 today, one less than the
 * owner counts on a calendar: the reported off-by-one on "the longest wait".
 * Never negative; an unreadable date reads 0, as before.
 */
export function daysInStage(
  enteredAtMs: number,
  nowMs: number,
  timeZone: string | null | undefined
): number {
  if (!Number.isFinite(enteredAtMs) || enteredAtMs > nowMs) return 0;
  const from = dayKeyInZone(enteredAtMs, timeZone);
  const to = dayKeyInZone(nowMs, timeZone);
  const asUtc = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.max(0, Math.round((asUtc(to) - asUtc(from)) / DAY));
}

/** How long a set of people has waited. Always sums to `total`. */
export interface WaitBuckets {
  total: number;
  /** Under 14 days. */
  recent: number;
  /** 14 up to 30 days. */
  over14: number;
  /** 30 days or more. */
  over30: number;
}

/** One function for every wait bar, so the three segments cannot miss anybody. */
export function waitBuckets(days: number[]): WaitBuckets {
  const buckets: WaitBuckets = { total: days.length, recent: 0, over14: 0, over30: 0 };
  for (const d of days) {
    if (d >= WAIT_LONG_DAYS) buckets.over30 += 1;
    else if (d >= WAIT_STUCK_DAYS) buckets.over14 += 1;
    else buckets.recent += 1;
  }
  return buckets;
}

/** A contact as it stands now: the census the stage cards count. */
export interface CensusRow {
  id: string;
  stage: string;
  /** Calendar days at the current stage (`daysInStage`). */
  days: number;
}

/**
 * What became of everyone who reached the FIRST stage in the window.
 *
 * A partition by where each person is NOW, so the parts always add up:
 *
 *   arrived = becameClients + onTheWay + stillWaiting + tooNew + left
 *
 * `stillWaiting` is the marker on the card: still in the first stage, there
 * for at least `JOURNEY_SETTLE_DAYS`. They have NOT left, which is why the
 * card no longer calls them "dropped off". `left` is only somebody the owner
 * moved to a lost or archived stage.
 */
export interface EntryCohort {
  entryStage: string;
  arrived: number;
  becameClients: number;
  onTheWay: number;
  stillWaiting: number;
  tooNew: number;
  left: number;
  /** Of `becameClients`, those whose recorded moves skipped every stage in between. */
  directToClient: number;
  /**
   * Whether any stage sits between the first stage and the first client stage.
   * Without one, "went straight to client" is true of everybody and says nothing.
   */
  hasStagesBetween: boolean;
  /** The `stillWaiting` people, longest wait first. */
  stillWaitingIds: string[];
}

const CLIENT_TYPES = new Set(['client', 'past_client']);
const LEFT_TYPES = new Set(['lost', 'archived']);

/**
 * The first stage a person can be waiting in: lowest position, not terminal.
 * Null when the positions do not order anything, which is the same honest
 * refusal `computeStageFlow` makes.
 */
export function entryStageOf(ranks: StageRank[]): StageRank | null {
  if (new Set(ranks.map(r => r.position)).size <= 1) return null;
  const sorted = [...ranks].sort((a, b) => a.position - b.position);
  return sorted.find(r => !TERMINAL_STAGE_TYPES.has(String(r.type ?? ''))) ?? null;
}

export function computeEntryCohort(
  moves: StageMove[],
  census: CensusRow[],
  ranks: StageRank[],
  options: { now: number; windowDays?: number; settleDays?: number }
): EntryCohort | null {
  const entry = entryStageOf(ranks);
  if (!entry) return null;

  const windowStart = options.now - (options.windowDays ?? DEFAULT_WINDOW_DAYS) * DAY;
  const settleDays = options.settleDays ?? JOURNEY_SETTLE_DAYS;
  const rankOf = new Map(ranks.map(r => [r.stageKey, r]));
  const currentById = new Map(census.map(row => [row.id, row]));

  /* Everyone whose arrival at the first stage is recorded inside the window. */
  const cohort = new Set<string>();
  for (const m of moves) {
    if (m.to === entry.stageKey && m.at >= windowStart) cohort.add(m.contactId);
  }

  /* The first client-type stage, and the stages strictly between it and the entry. */
  const sorted = [...ranks].sort((a, b) => a.position - b.position);
  const firstClient = sorted.find(r => r.position > entry.position && CLIENT_TYPES.has(String(r.type ?? '')));
  const between = new Set(
    sorted
      .filter(r => r.position > entry.position && (!firstClient || r.position < firstClient.position))
      .filter(r => !TERMINAL_STAGE_TYPES.has(String(r.type ?? '')))
      .map(r => r.stageKey)
  );
  const touchedBetween = new Set(moves.filter(m => m.to && between.has(m.to)).map(m => m.contactId));

  const result: EntryCohort = {
    entryStage: entry.stageKey,
    arrived: 0,
    becameClients: 0,
    onTheWay: 0,
    stillWaiting: 0,
    tooNew: 0,
    left: 0,
    directToClient: 0,
    hasStagesBetween: between.size > 0,
    stillWaitingIds: [],
  };
  const waiting: CensusRow[] = [];

  for (const id of cohort) {
    const row = currentById.get(id);
    /* Deleted since: leaves the cohort, as `parseStageMoveFromEvent` already does. */
    if (!row) continue;
    result.arrived += 1;

    const type = String(rankOf.get(row.stage)?.type ?? '');
    if (row.stage === entry.stageKey) {
      if (row.days >= settleDays) {
        result.stillWaiting += 1;
        waiting.push(row);
      } else {
        result.tooNew += 1;
      }
    } else if (CLIENT_TYPES.has(type)) {
      result.becameClients += 1;
      if (!touchedBetween.has(id)) result.directToClient += 1;
    } else if (LEFT_TYPES.has(type)) {
      result.left += 1;
    } else {
      result.onTheWay += 1;
    }
  }

  result.stillWaitingIds = waiting.sort((a, b) => b.days - a.days).map(row => row.id);
  return result;
}
