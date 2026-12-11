/**
 * What she acts on, and what she reads and leaves.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 109 ROWS OF THIS, READ BY NOTHING
 *
 * `owner_insight_history` has recorded every view, action and dismissal since
 * September. No advisory code has ever read it. So the module has shown the
 * same kind of card for three months without ever noticing which kinds she
 * engages with.
 *
 * On the reporting account: 53 views across 24 detectors, 10 handed to an agent
 * across 4, 5 acted across 3, 3 dismissed across 3.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `was_helpful` IS NULL ON EVERY ROW, SO IT IS NOT USED
 *
 * The thumbs were never pressed — 0 of 109. A ranking that leaned on it would
 * be leaning on nothing, and worse, a null read as "not helpful" would quietly
 * demote every card on the platform. What she DID is on the rows regardless,
 * and it is the stronger signal anyway.
 *
 * ⚠️ `seenAndLeft` IS NOT CALLED "IGNORED", on purpose. A card she read and
 * left may be one she disagreed with, one she had already handled elsewhere, or
 * one she will come back to. The difference matters before anything ranks on
 * it, and naming the field for the inference rather than the observation is how
 * a guess becomes a fact two files later.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONLY INTERPRETER, AND NO LONGER A QUERY (learning loop Phase A, slice 1)
 *
 * There used to be two readers of this table that disagreed: this one (every
 * row, no window, snoozes dropped, a failed read logged at `warn`) and
 * `InsightPrioritizer.loadOwnerHistory` (the newest 100 rows, the query error
 * ignored, snoozes counted its own way). Now:
 *
 *   - `OwnerReactionRepository.listSince` is the only SELECT (rule 1, F-6);
 *   - this function is the only place a row is given a meaning (A0-R1);
 *   - the prioritizer reads `learned.attention`, never the table.
 *
 * The window is 90 days (A0-R5, R-5): time, never a row count. One snooze rule
 * (A0-R4, A1-R1): a snooze is a dismissal with the sub-reason `snoozed`. A
 * failed read logs once at `error` and returns `unreadable`, which the ranking
 * treats as neutral and never as "she ignored everything" (A0-R3).
 *
 * Outcome verdicts (A0-R14) are read here too, so the ranking has one source
 * for "what she did and how it turned out". They are a SECOND read with their
 * own silence: unreadable verdicts cost the outcome term, not the history.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHICH ADVISOR TYPES ARE QUIET (learning loop Phase B, B-4: SB-3, WR-2, WR-3)
 *
 * Quiet state is decided here too, so there is one place where "is this type
 * quiet now" and "how long is its run since the last spell" are answered.
 * The rows live in `advisor_quiet_state` (SB-1), read through
 * `AdvisorQuietStateRepository.listForUser`, which only this file calls
 * (one-reader guard rule 7).
 *
 * The quiet reader has NO DEFAULT (WR-3). `learnAttention` builds the `quiet`
 * part only when a caller passes it, and `buildLearned` does not, so the
 * detect cron, chat and every other `buildBusinessState` caller never read
 * the table. The two request paths that need quiet state (the advisor GET and
 * the press, B-5) call `learnQuiet` and pass the reader explicitly.
 *
 * The run after `run_from` is counted with the shared rule (`countRun`,
 * `isNegative`) over ADVISOR rows only (OB-1: Needs-you and held items are
 * never quieted). `negativeRun` in `byType` keeps its meaning (Phase C and B2
 * read it). Quiet-state rows are not reactions and never enter `byType`.
 *
 * @module lib/business-os/insight/learn/attention
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { OwnerReactionRepository } from '@/lib/repositories/OwnerReactionRepository';
import type { AdvisorQuietStateRepository } from '@/lib/repositories/AdvisorQuietStateRepository';
import { MeasurementRepository } from '../outcome/MeasurementRepository';
import type {
  AttentionPart,
  DetectorAttention,
  DetectorOutcomes,
  QuietPart,
  QuietStateValue,
  QuietType,
  ReactionCounts,
  ReactionEvent,
  RecommendationTypeStats,
} from './types';
import type {
  AdvisorQuietStateRow,
  AgentRepositoryResult as RepositoryResult,
  OwnerReactionRow,
} from '@/lib/repositories/types';
/*
 * What a row MEANS lives in the shared pure module (Phase B, SA ruling SB-4):
 * the admin measures read the same rows through the same rules, so the A1-R1
 * mapping, the type rule and the run rules are written once.
 */
import {
  asAction,
  asReaction,
  countRun,
  isCleanApproval,
  isNegative,
  readRow,
  recommendationTypeOf,
} from './reactionMeaning';

const logger = createLogger({ module: 'InsightLearnAttention' });

/**
 * How far back her reactions are read (A0-R5; SA set 90 days in R-5).
 *
 * Time, not a row count. The prioritizer's old `.limit(100)` meant a busy
 * month pushed last quarter out of the ranking and a quiet one kept a year in;
 * the same owner was judged on different spans depending on how often she
 * clicked. Ninety days is also the window existing rows are read under after
 * the no-backfill ruling (OQ-4).
 */
export const ATTENTION_WINDOW_DAYS = 90;

const DAY_MS = 86_400_000;

/** How many recent reactions each type carries, newest first (A1-R4). */
export const RECENT_REACTIONS = 10;

/*
 * The reactions and the legacy actions (anything else is counted only in
 * `everShown`) are declared in `reactionMeaning.ts` (SB-4).
 */

/**
 * The readers this function uses. Injected only by tests; production callers
 * pass nothing and get repositories built on the caller's own client, so the
 * reads run as whoever built the state (the service role in the detect cron).
 */
export interface AttentionReaders {
  reactions?: Pick<OwnerReactionRepository, 'listSince'>;
  measurements?: Pick<MeasurementRepository, 'verdictCountsSince'>;
  /**
   * The quiet-state reader (Phase B). NO DEFAULT, on purpose (SA WR-3): when it
   * is absent the `quiet` part is not built and the table is not read. Only
   * the advisor GET and the press pass it, through `learnQuiet`.
   */
  quietState?: Pick<AdvisorQuietStateRepository, 'listForUser'>;
}

export async function learnAttention(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date(),
  readers: AttentionReaders = {}
): Promise<AttentionPart> {
  const reactions = readers.reactions ?? new OwnerReactionRepository(supabase);
  const measurements = readers.measurements ?? new MeasurementRepository(supabase);
  const since = new Date(now.getTime() - ATTENTION_WINDOW_DAYS * DAY_MS);

  const [history, verdicts, quietState] = await Promise.all([
    reactions.listSince(userId, since),
    /*
     * Its own failure is its own: `verdictCountsSince` logs and returns null,
     * and a throw is caught here so it can never take the history down with it.
     */
    measurements.verdictCountsSince(userId, since).catch(err => {
      logger.error({ err, userId }, 'Outcome verdicts threw; ranking without them');
      return null;
    }),
    /* Read only when the caller passed the reader (WR-3); its failure is its own too. */
    readers.quietState ? readQuietState(readers.quietState, userId) : Promise.resolve(undefined),
  ]);

  const historyRows = history.error || !history.data ? null : history.data;
  /* Present only when the reader was passed (WR-3); absent, never null, otherwise. */
  const quietPart =
    quietState === undefined ? {} : { quiet: quietPartFrom(quietState, historyRows, now, userId, null) };

  if (history.error || !history.data) {
    /* `error`, not `warn`: a ranking that silently lost its history is a defect, not noise. */
    logger.error({ err: history.error, userId }, 'Could not read what she has engaged with');
    return {
      ...quietPart,
      /*
       * Fails to REFUSE. An unreadable history must not read as "she has
       * ignored everything", which is what an empty result would mean to a
       * ranking built on this.
       */
      read: { state: 'unreadable', onUnknown: 'refuse', reason: 'owner_insight_history unreadable' },
      byDetector: null,
      everShown: null,
      /*
       * Not carried either. Outcomes without the history they belong to would
       * let half the signal move a ranking the other half cannot see.
       */
      outcomes: null,
      byType: null,
    };
  }

  const rows = history.data;
  const tally = new Map<string, DetectorAttention>();

  for (const row of rows) {
    const detectorId = row.detector_id;
    if (!detectorId) continue;

    /*
     * A row in the D-1 vocabulary on an ADVISOR card (slice 6). Counted in
     * `fromReactions`, never also through `action`, so one row is one count.
     * Needs-you rows carry no detector and never reach this tally: their
     * stats live in `byType` only, which ranks nothing (R-6 scope).
     */
    const reacted = asReaction(row.reaction);
    if (reacted) {
      const held = tally.get(detectorId) ?? emptyDetector(detectorId);
      held.fromReactions = held.fromReactions ?? emptyCounts();
      held.fromReactions[reacted] += 1;
      tally.set(detectorId, held);
      continue;
    }

    const action = asAction(row.action);
    if (!action) continue;

    const held =
      tally.get(detectorId) ??
      ({
        detectorId,
        viewed: 0,
        acted: 0,
        dismissed: 0,
        snoozed: 0,
        automated: 0,
        seenAndLeft: 0,
      } satisfies DetectorAttention);

    if (action === 'snoozed') {
      /*
       * THE ONE SNOOZE RULE (A0-R4, A1-R1). A snooze is a dismissal whose
       * sub-reason is "not now": counted as `dismissed`, and recorded in
       * `snoozed` so the sub-reason is not lost. The old two readers disagreed
       * here (one dropped snoozes, one kept them outside every rate).
       */
      held.dismissed += 1;
      held.snoozed += 1;
    } else {
      held[action] += 1;
    }
    tally.set(detectorId, held);
  }

  const byDetector = [...tally.values()].map(entry => ({
    ...entry,
    /*
     * Views that led to nothing. Floored at zero because the three
     * dispositions are not strictly subsets of `viewed`: a card acted on from
     * the daily email was never marked viewed, and a negative here would be
     * arithmetic leaking into a count she could read. `dismissed` already
     * holds the snoozes, so they are subtracted once.
     */
    seenAndLeft: Math.max(0, entry.viewed - entry.acted - entry.dismissed - entry.automated),
  }));

  /* Most-engaged first, so a caller reading the head of the list reads what matters to her. */
  byDetector.sort(
    (a, b) =>
      b.acted + b.automated - (a.acted + a.automated) ||
      b.viewed - a.viewed ||
      a.detectorId.localeCompare(b.detectorId)
  );

  const outcomes: DetectorOutcomes[] | null =
    verdicts === null
      ? null
      : [...verdicts.entries()]
          .map(([detectorId, counts]) => ({ detectorId, ...counts }))
          .sort((a, b) => a.detectorId.localeCompare(b.detectorId));

  return {
    read: { state: 'ok', onUnknown: 'refuse' },
    byDetector,
    /*
     * Every row EXCEPT the Needs-you ones, exactly as before slice 6. Needs-you
     * exposures and reactions share the table now (R-1), and every one of them
     * carries a gap id (a held send's too, SR-2), so counting them here would
     * change what this denominator has always meant.
     */
    everShown: rows.filter(row => !row.gap_id).length,
    outcomes,
    byType: statsByType(rows),
    ...quietPart,
  };
}

// ── the quiet part (Phase B, B-4) ───────────────────────────────────────────

/** What `learnQuiet` reads: only the quiet state, or the history too for one press. */
export type QuietOptions =
  /* The advisor GET: the quiet state only, never the history (one small read per load). */
  | { runs: false }
  /* The press: the history too, so the run of the pressed type can be counted. */
  | { runsFor: string };

/**
 * The readers `learnQuiet` uses. `quietState` is REQUIRED (WR-3: passed
 * explicitly, never built by default). `reactions` defaults to the repository
 * on the caller's client, exactly as in `learnAttention`.
 */
export interface QuietReaders {
  quietState: Pick<AdvisorQuietStateRepository, 'listForUser'>;
  reactions?: Pick<OwnerReactionRepository, 'listSince'>;
}

/**
 * Only the `quiet` part, for the two request paths that need nothing else
 * (W-Q4). It runs the same internal code `learnAttention` runs, so there is one
 * place where quiet is decided. Never rejects: a failed read is reported in
 * the part (`active: null` / `runByType: null`), and the caller fails open.
 */
export async function learnQuiet(
  supabase: SupabaseClient,
  userId: string,
  now: Date,
  options: QuietOptions,
  readers: QuietReaders
): Promise<QuietPart> {
  if ('runs' in options) {
    const quietState = await readQuietState(readers.quietState, userId);
    return quietPartFrom(quietState, 'not_asked', now, userId, null);
  }

  const reactions = readers.reactions ?? new OwnerReactionRepository(supabase);
  const since = new Date(now.getTime() - ATTENTION_WINDOW_DAYS * DAY_MS);
  const [history, quietState] = await Promise.all([
    reactions.listSince(userId, since).catch(err => ({ data: null, error: err as Error })),
    readQuietState(readers.quietState, userId),
  ]);

  if (history.error || !history.data) {
    logger.error({ err: history.error, userId }, 'Could not read her history; no quiet run counted');
  }
  const historyRows = history.error || !history.data ? null : history.data;
  return quietPartFrom(quietState, historyRows, now, userId, options.runsFor);
}

const QUIET_STATES: readonly QuietStateValue[] = ['quiet_not_now', 'quiet_not_relevant', 'quiet_unanswered'];

function asQuietState(value: unknown): QuietStateValue | undefined {
  return QUIET_STATES.find(candidate => candidate === value);
}

/** The quiet state, with a throw turned into a returned error (never a rejection). */
async function readQuietState(
  reader: Pick<AdvisorQuietStateRepository, 'listForUser'>,
  userId: string
): Promise<RepositoryResult<AdvisorQuietStateRow[]>> {
  try {
    return await reader.listForUser(userId);
  } catch (err) {
    return { data: null, error: err as Error };
  }
}

/**
 * An advisor row (OB-1): no gap id (so never Needs-you or held), and either
 * marked advisor or a legacy row with a detector, the same reading
 * `statsByType` gives `surface`.
 */
function isAdvisorRow(row: OwnerReactionRow): boolean {
  if (row.gap_id) return false;
  return row.surface === 'advisor' || (!row.surface && Boolean(row.detector_id));
}

/** Milliseconds, or null for a value that does not parse. */
function timeOf(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * The one decision of what is quiet (SB-3). `history` is the rows newest
 * first, `null` when unreadable, or `'not_asked'` when the caller wanted no
 * runs. `onlyType` limits the runs to the pressed type.
 */
function quietPartFrom(
  quietState: RepositoryResult<AdvisorQuietStateRow[]>,
  history: OwnerReactionRow[] | null | 'not_asked',
  now: Date,
  userId: string,
  onlyType: string | null
): QuietPart {
  if (quietState.error || !quietState.data) {
    /*
     * One line at `error`, and only this part is lost (SA condition 3). Fails
     * OPEN: nothing is hidden and no spell is started on a state we could not
     * read, which is the direction that never hides what she did not agree to.
     */
    logger.error({ err: quietState.error, userId }, 'Could not read the advisor quiet state; nothing is quiet');
    return {
      read: { state: 'unreadable', onUnknown: 'assume_absent', reason: 'advisor_quiet_state unreadable' },
      active: null,
      runByType: null,
      runEndsAt: null,
    };
  }

  const nowMs = now.getTime();
  const runFromByType = new Map<string, number | null>();
  const active: QuietType[] = [];

  for (const row of quietState.data) {
    runFromByType.set(row.recommendation_type, timeOf(row.run_from));
    const state = asQuietState(row.state);
    if (!state) continue;
    /*
     * Effective quiet: a quiet state with no end date (Not relevant, until
     * undone) or an end date still ahead. A Not now whose date passed stays as
     * it is in the table; it simply stops being quiet, and its `run_from`
     * still bounds the next run.
     */
    const until = timeOf(row.hidden_until);
    if (row.hidden_until !== null && (until === null || until <= nowMs)) continue;
    active.push({
      recommendationType: row.recommendation_type,
      state,
      hiddenUntil: row.hidden_until,
      insightId: row.insight_id,
    });
  }

  if (history === 'not_asked') {
    return { read: { state: 'ok', onUnknown: 'assume_absent' }, active, runByType: null, runEndsAt: null };
  }
  if (history === null) {
    return {
      read: { state: 'partial', onUnknown: 'assume_absent', reason: 'owner_insight_history unreadable; no run counted' },
      active,
      runByType: null,
      runEndsAt: null,
    };
  }

  /* Per advisor type, its reactions after `run_from`, newest first (the rows' order). */
  const eventsByType = new Map<string, ReactionEvent[]>();
  for (const row of history) {
    if (!isAdvisorRow(row)) continue;
    const type = recommendationTypeOf(row);
    if (!type || (onlyType !== null && type !== onlyType)) continue;

    const read = readRow(row);
    if (!read || 'exposure' in read) continue;

    /*
     * B1-R3: a reaction at or before `run_from` never counts toward the next
     * run. With no row the whole 90-day window counts (OB-9). Strictly after:
     * `run_from` IS the triggering press's own `created_at` (WR-2), so that
     * press is excluded from the next run whatever the app clock said.
     */
    if (runFromByType.has(type)) {
      const runFrom = runFromByType.get(type) ?? null;
      const at = timeOf(row.created_at);
      if (runFrom === null || at === null || at <= runFrom) continue;
    }

    const events = eventsByType.get(type) ?? [];
    events.push(read.event);
    eventsByType.set(type, events);
  }

  const runByType: Record<string, number> = {};
  const runEndsAt: Record<string, string> = {};
  for (const [type, events] of eventsByType) {
    const run = countRun(events, event => isNegative(event.reaction));
    runByType[type] = run;
    /* WR-2: the database time of the newest counted reaction, passed on as read. */
    if (run > 0) runEndsAt[type] = events[0].at;
  }

  return { read: { state: 'ok', onUnknown: 'assume_absent' }, active, runByType, runEndsAt };
}

function emptyCounts(): ReactionCounts {
  return { approved: 0, edited: 0, dismissed: 0, ignored: 0, expired: 0 };
}

function emptyDetector(detectorId: string): DetectorAttention {
  return { detectorId, viewed: 0, acted: 0, dismissed: 0, snoozed: 0, automated: 0, seenAndLeft: 0 };
}

/*
 * `readRow` (ONE ROW, ONE MEANING, A1-R1) moved to `reactionMeaning.ts` with
 * the type and run rules (Phase B, SB-4), unchanged.
 */

/**
 * Counts, the recent reactions in order, and the two current runs, per
 * recommendation type (A1-R4). `rows` arrive newest first (the repository's
 * order), so the first reactions met are the most recent, and a run is
 * counted from the newest reaction until the first one that breaks it.
 *
 * The type is the stored `recommendation_type`, else the detector id (every
 * advisor row written before slice 6). A row with neither has no type and is
 * skipped rather than guessed.
 */
function statsByType(rows: OwnerReactionRow[]): RecommendationTypeStats[] {
  const byType = new Map<string, RecommendationTypeStats & { events: ReactionEvent[] }>();

  for (const row of rows) {
    const type = recommendationTypeOf(row);
    if (!type) continue;

    const read = readRow(row);
    if (!read) continue;

    const stats =
      byType.get(type) ??
      {
        recommendationType: type,
        surface:
          row.surface === 'advisor' || (!row.surface && row.detector_id)
            ? ('advisor' as const)
            : row.surface === 'needs_you'
              ? ('needs_you' as const)
              : ('other' as const),
        counts: emptyCounts(),
        exposures: 0,
        recent: [],
        negativeRun: 0,
        cleanApprovedRun: 0,
        events: [],
      };

    if ('exposure' in read) {
      stats.exposures += 1;
    } else {
      const { event } = read;
      stats.counts[event.reaction] += 1;
      if (stats.recent.length < RECENT_REACTIONS) stats.recent.push(event);
      stats.events.push(event);
    }

    byType.set(type, stats);
  }

  return [...byType.values()]
    .map(stats => ({
      recommendationType: stats.recommendationType,
      surface: stats.surface,
      counts: stats.counts,
      exposures: stats.exposures,
      recent: stats.recent,
      /* The shared run rules (SB-4), over the type's reactions newest first. */
      negativeRun: countRun(stats.events, event => isNegative(event.reaction)),
      /* "Clean" is approved as it stood: an edit breaks the run (Phase C reads it). */
      cleanApprovedRun: countRun(stats.events, isCleanApproval),
    }))
    .sort((a, b) => a.recommendationType.localeCompare(b.recommendationType));
}
