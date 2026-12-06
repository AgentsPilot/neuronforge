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
 * @module lib/business-os/insight/learn/attention
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';
import type { AttentionPart, DetectorAttention } from './types';

const logger = createLogger({ module: 'InsightLearnAttention' });

/** The actions the history records. Anything else is counted only in `everShown`. */
const ACTIONS = ['viewed', 'acted', 'dismissed', 'automated'] as const;
type Action = (typeof ACTIONS)[number];

export async function learnAttention(
  supabase: SupabaseClient,
  userId: string
): Promise<AttentionPart> {
  type Row = { detector_id: string | null; action: string | null };

  let rows: Row[];
  try {
    const result = await supabase
      .from('owner_insight_history')
      .select('detector_id, action')
      .eq('user_id', userId);
    if (result.error) throw result.error;
    rows = (result.data ?? []) as Row[];
  } catch (err) {
    logger.warn({ err, userId }, 'Could not read what she has engaged with');
    return {
      /*
       * Fails to REFUSE. An unreadable history must not read as "she has
       * ignored everything", which is what an empty result would mean to a
       * ranking built on this.
       */
      read: { state: 'unreadable', onUnknown: 'refuse', reason: 'owner_insight_history unreadable' },
      byDetector: null,
      everShown: null,
    };
  }

  const tally = new Map<string, DetectorAttention>();

  for (const row of rows) {
    const detectorId = row.detector_id;
    if (!detectorId) continue;

    const action = ACTIONS.find(candidate => candidate === row.action) as Action | undefined;
    if (!action) continue;

    const held =
      tally.get(detectorId) ??
      ({
        detectorId,
        viewed: 0,
        acted: 0,
        dismissed: 0,
        automated: 0,
        seenAndLeft: 0,
      } satisfies DetectorAttention);

    held[action] += 1;
    tally.set(detectorId, held);
  }

  const byDetector = [...tally.values()].map(entry => ({
    ...entry,
    /*
     * Views that led to nothing. Floored at zero because the three
     * dispositions are not strictly subsets of `viewed`: a card acted on from
     * the daily email was never marked viewed, and a negative here would be
     * arithmetic leaking into a count she could read.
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

  return { read: { state: 'ok', onUnknown: 'refuse' }, byDetector, everShown: rows.length };
}
