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
 * @module lib/business-os/insight/learn/attention
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import { OwnerReactionRepository } from '@/lib/repositories/OwnerReactionRepository';
import { MeasurementRepository } from '../outcome/MeasurementRepository';
import type {
  AttentionPart,
  DetectorAttention,
  DetectorOutcomes,
  ReactionCounts,
  ReactionEvent,
  RecommendationTypeStats,
} from './types';
import type { OwnerReactionRow } from '@/lib/repositories/types';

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

/** The five reactions (D-1, A1-R1). `viewed` is exposure, never one of them. */
const REACTIONS = ['approved', 'edited', 'dismissed', 'ignored', 'expired'] as const;
type Reaction = (typeof REACTIONS)[number];

/** How many recent reactions each type carries, newest first (A1-R4). */
export const RECENT_REACTIONS = 10;

/** The actions the history records. Anything else is counted only in `everShown`. */
const ACTIONS = ['viewed', 'acted', 'dismissed', 'snoozed', 'automated'] as const;
type Action = (typeof ACTIONS)[number];

/**
 * The readers this function uses. Injected only by tests; production callers
 * pass nothing and get repositories built on the caller's own client, so the
 * reads run as whoever built the state (the service role in the detect cron).
 */
export interface AttentionReaders {
  reactions?: Pick<OwnerReactionRepository, 'listSince'>;
  measurements?: Pick<MeasurementRepository, 'verdictCountsSince'>;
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

  const [history, verdicts] = await Promise.all([
    reactions.listSince(userId, since),
    /*
     * Its own failure is its own: `verdictCountsSince` logs and returns null,
     * and a throw is caught here so it can never take the history down with it.
     */
    measurements.verdictCountsSince(userId, since).catch(err => {
      logger.error({ err, userId }, 'Outcome verdicts threw; ranking without them');
      return null;
    }),
  ]);

  if (history.error || !history.data) {
    /* `error`, not `warn`: a ranking that silently lost its history is a defect, not noise. */
    logger.error({ err: history.error, userId }, 'Could not read what she has engaged with');
    return {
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
    const reacted = REACTIONS.find(candidate => candidate === row.reaction) as Reaction | undefined;
    if (reacted) {
      const held = tally.get(detectorId) ?? emptyDetector(detectorId);
      held.fromReactions = held.fromReactions ?? emptyCounts();
      held.fromReactions[reacted] += 1;
      tally.set(detectorId, held);
      continue;
    }

    const action = ACTIONS.find(candidate => candidate === row.action) as Action | undefined;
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
  };
}

function emptyCounts(): ReactionCounts {
  return { approved: 0, edited: 0, dismissed: 0, ignored: 0, expired: 0 };
}

function emptyDetector(detectorId: string): DetectorAttention {
  return { detectorId, viewed: 0, acted: 0, dismissed: 0, snoozed: 0, automated: 0, seenAndLeft: 0 };
}

/**
 * ONE ROW, ONE MEANING (A1-R1). A row written in the D-1 vocabulary is read as
 * it says; a legacy advisor row (action only, written before slice 6 and still
 * by the advisor card) is mapped at read time, never backfilled (OQ-4):
 * `acted` and `automated` are `approved`, `dismissed` is `dismissed`, `snoozed`
 * is `dismissed` with the sub-reason `snoozed`. `viewed` is exposure.
 */
function readRow(row: OwnerReactionRow): { exposure: true } | { event: ReactionEvent } | null {
  const reacted = REACTIONS.find(candidate => candidate === row.reaction) as Reaction | undefined;
  if (reacted) return { event: { reaction: reacted, subReason: row.sub_reason ?? null, at: row.created_at } };

  switch (row.action) {
    case 'viewed':
      return { exposure: true };
    case 'acted':
    case 'automated':
      return { event: { reaction: 'approved', subReason: null, at: row.created_at } };
    case 'dismissed':
      return { event: { reaction: 'dismissed', subReason: null, at: row.created_at } };
    case 'snoozed':
      return { event: { reaction: 'dismissed', subReason: 'snoozed', at: row.created_at } };
    default:
      return null;
  }
}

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
  const byType = new Map<
    string,
    RecommendationTypeStats & { negativeOpen: boolean; cleanOpen: boolean }
  >();

  for (const row of rows) {
    const type = row.recommendation_type ?? row.detector_id;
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
        negativeOpen: true,
        cleanOpen: true,
      };

    if ('exposure' in read) {
      stats.exposures += 1;
    } else {
      const { event } = read;
      stats.counts[event.reaction] += 1;
      if (stats.recent.length < RECENT_REACTIONS) stats.recent.push(event);

      const negative = event.reaction === 'dismissed' || event.reaction === 'expired' || event.reaction === 'ignored';
      if (stats.negativeOpen && negative) stats.negativeRun += 1;
      else stats.negativeOpen = false;

      /* "Clean" is approved as it stood: an edit breaks the run (Phase C reads it). */
      if (stats.cleanOpen && event.reaction === 'approved') stats.cleanApprovedRun += 1;
      else stats.cleanOpen = false;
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
      negativeRun: stats.negativeRun,
      cleanApprovedRun: stats.cleanApprovedRun,
    }))
    .sort((a, b) => a.recommendationType.localeCompare(b.recommendationType));
}
