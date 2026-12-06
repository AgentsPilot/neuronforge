/**
 * Ask the cards about a record again, the moment that record changes.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY
 *
 * An insight closes when the nightly detection run stops finding it
 * (`resolveStaleInsights`). So an owner who completed the one overdue task an
 * "overdue follow-up" card was about still saw the card for the rest of the
 * day, saying the task was undone. Reported from a live account: the task was
 * completed at 19:08, the card would have closed at 03:30 the next morning.
 *
 * Generic on purpose: it reads which open insights NAME the record
 * (`affected_entity_ids`) and re-runs each one's detector through
 * `rerunForReading`, the same yardstick the outcome loop uses. A detector that
 * no longer fires closes its card. One that still fires (other tasks are
 * still overdue) leaves it for the nightly run to restate. A failed re-run
 * closes nothing: "could not look" is never read as "nothing there".
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { supabaseServer } from '@/lib/supabaseServer';
import { createLogger } from '@/lib/logger';
import { InsightRepository } from '@/lib/business-os/insight/repository/InsightRepository';
import { rerunForReading } from '@/lib/business-os/insight/outcome/detectorRerun';

const logger = createLogger({ module: 'InsightRecheckForEntity' });

/**
 * Returns how many cards were closed. Never throws: callers run it after
 * their own write has succeeded, and a card that lingers until tonight is the
 * worst this can leave behind.
 */
export async function recheckInsightsForEntity(userId: string, entityId: string): Promise<number> {
  try {
    /* Service role, scoped by `user_id` in every repository read and write:
       the detectors themselves run under it in the nightly cron. */
    const repository = new InsightRepository(supabaseServer);
    const { data: naming, error } = await repository.openInsightsNaming(userId, entityId);
    if (error || !naming || naming.length === 0) return 0;

    let closed = 0;
    for (const detectorId of new Set(naming.map(row => row.detector_id))) {
      const reading = await rerunForReading(supabaseServer, userId, detectorId);
      if (!reading?.resolved) continue;

      const ids = naming.filter(row => row.detector_id === detectorId).map(row => row.id);
      const { data } = await repository.resolveByIds(userId, ids);
      closed += data ?? 0;
    }

    if (closed > 0) logger.info({ userId, entityId, closed }, 'Closed cards about a record that changed');
    return closed;
  } catch (err) {
    logger.warn({ err, userId, entityId }, 'Could not re-check the cards about a record');
    return 0;
  }
}
