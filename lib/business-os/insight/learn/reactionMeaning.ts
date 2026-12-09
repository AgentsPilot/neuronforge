/**
 * What one owner-reaction row MEANS. The only place that decides it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A SHARED MODULE (learning loop Phase B, SA ruling SB-4 on OQ-B5)
 *
 * R-5 said only `learnAttention` interprets `owner_insight_history`. Phase B's
 * admin measures (B2) must compute rates from the same rows, and a second copy
 * of the A1-R1 mapping inside the measures would be exactly the drift R-5 was
 * written to stop: the prioritizer once counted snoozes its own way, and the
 * same owner had two histories depending on which file asked.
 *
 * SA's reading: R-5's intent is ONE MEANING per row, not one caller. So the
 * meaning lives here, and both readers import it:
 *
 *   - `learn/attention.ts` (the ranking, and Phase B's quiet run later);
 *   - `lib/business-os/learning-loop/weeklyMeasures.ts` (the admin measures).
 *
 * The one-reader guard (`learn/__tests__/oneReaderOfHistory.guard.test.ts`,
 * rule 6) fails if any other file maps a legacy action to a reaction.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PURE, ON PURPOSE
 *
 * No repository, no Supabase client, no logger. It takes the row's fields and
 * returns facts, so the admin computation and the ranking can share it without
 * one dragging the other's dependencies along, and so a test can pin it with
 * plain objects. Its import list is pinned by `reactionMeaning.test.ts`.
 *
 * @module lib/business-os/insight/learn/reactionMeaning
 */

import type { ReactionEvent } from './types';

/** The five reactions (D-1, A1-R1). `viewed` is exposure, never one of them. */
export const REACTIONS = ['approved', 'edited', 'dismissed', 'ignored', 'expired'] as const;
export type Reaction = (typeof REACTIONS)[number];

/** The legacy actions the history records (`owner_insight_history.action` CHECK, 20260801). */
export const ACTIONS = ['viewed', 'acted', 'dismissed', 'snoozed', 'automated'] as const;
export type Action = (typeof ACTIONS)[number];

/**
 * The gap id a held send's reaction carries (SA SR-2, slice 7). Read here so
 * "held" is decided in one place; the writer's constant is
 * `HELD_FOR_APPROVAL` in `jobs/preSendGate.ts` (server only, so not imported).
 */
export const HELD_GAP_ID = 'held_for_approval';

/**
 * The fields of one history row this module reads. Structural, so both the
 * ranking's row (`OwnerReactionRow`) and the admin reader's row fit it without
 * this file importing either repository's types.
 */
export interface ReactionRowFacts {
  action?: string | null;
  reaction?: string | null;
  sub_reason?: string | null;
  created_at: string;
  recommendation_type?: string | null;
  detector_id?: string | null;
  insight_id?: string | null;
  gap_id?: string | null;
  job_id?: string | null;
}

/** What a row is, once read: an exposure, a reaction, or nothing countable. */
export type ReadRowResult = { exposure: true } | { event: ReactionEvent } | null;

/** The value as a reaction, or undefined. */
export function asReaction(value: unknown): Reaction | undefined {
  return REACTIONS.find(candidate => candidate === value);
}

/** The value as a legacy action, or undefined. */
export function asAction(value: unknown): Action | undefined {
  return ACTIONS.find(candidate => candidate === value);
}

/**
 * ONE ROW, ONE MEANING (A1-R1). A row written in the D-1 vocabulary is read as
 * it says; a legacy advisor row (action only, written before slice 6 and still
 * by the advisor card) is mapped at read time, never backfilled (OQ-4):
 * `acted` and `automated` are `approved`, `dismissed` is `dismissed`, `snoozed`
 * is `dismissed` with the sub-reason `snoozed`. `viewed` is exposure.
 */
export function readRow(row: ReactionRowFacts): ReadRowResult {
  const reacted = asReaction(row.reaction);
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
 * The row's recommendation type (A1-R2): the stored `recommendation_type`,
 * else the detector id (every advisor row written before slice 6). Null when
 * neither is set: such a row has no type and is skipped rather than guessed
 * (callers also skip an empty string).
 */
export function recommendationTypeOf(row: ReactionRowFacts): string | null {
  return row.recommendation_type ?? row.detector_id ?? null;
}

/** The three kinds of item a reaction can be about (SA correction S-5). */
export type ItemKind = 'held' | 'needs_you' | 'advisor';

/**
 * What kind of item the row is about, from the keys it carries (S-5), never
 * from `surface`: that column is null on legacy advisor rows and `system` on
 * aged-out Needs-you rows.
 *
 *   `gap_id = 'held_for_approval'`  held send
 *   any other `gap_id`              Needs-you item (an aged-out row included)
 *   `insight_id`                    advisor card
 *
 * Held is checked first: a held send's reaction carries the held gap id AND
 * may carry nothing else that tells it apart.
 */
export function itemKindOf(row: ReactionRowFacts): ItemKind | null {
  if (row.gap_id === HELD_GAP_ID) return 'held';
  if (row.gap_id) return 'needs_you';
  if (row.insight_id) return 'advisor';
  return null;
}

/**
 * A "Needs-you send" (SA correction S-4): a Needs-you reaction whose stored
 * `job_id` is set, i.e. the item is about a job that contacts a client. Keyed
 * on the stored job, not on mapping `action_id`: a "Not now" row stores
 * `action_id = 'not_now'` and an aged-out row stores none, and both carry the
 * job. Navigation-only actions store no job, so they stay outside (G-4).
 */
export function isNeedsYouSend(row: ReactionRowFacts): boolean {
  return Boolean(row.job_id) && itemKindOf(row) === 'needs_you';
}

/** A negative reaction: it extends a negative run (B1-R2). */
export function isNegative(reaction: Reaction): boolean {
  return reaction === 'dismissed' || reaction === 'expired' || reaction === 'ignored';
}

/**
 * A clean approval: `approved`, not `edited` (Phase C reads its run).
 *
 * A1-R9's "`no_draft` and `unknown` draft outcomes count as approved" is
 * already true of the stored reaction: the writer maps every draft outcome but
 * `edited` onto `approved` (`recordNeedsYouReaction.reactionForDraftOutcome`),
 * so the draft outcome is detail beside the reaction and is not re-read here.
 */
export function isCleanApproval(event: Pick<ReactionEvent, 'reaction'>): boolean {
  return event.reaction === 'approved';
}

/**
 * The current run: how many events, from the first (the newest, when the list
 * is newest first), satisfy `isMember` before the first one that does not.
 * Exposures are not events, so they neither count nor break a run.
 */
export function countRun<T>(events: readonly T[], isMember: (event: T) => boolean): number {
  let run = 0;
  for (const event of events) {
    if (!isMember(event)) break;
    run += 1;
  }
  return run;
}
