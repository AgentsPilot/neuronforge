/**
 * A detector's own cooldown is the one that applies — and a card on screen has none.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FOUND IN AUDIT, 2026-10-06. `applyCooldowns` read
 * `CATEGORY_COOLDOWNS[category]` and never looked at the detector's
 * `cooldownHours`, which every one of the 46 declares. Two sources of truth,
 * and the invisible one won.
 *
 * Most values agreed by coincidence, which is why it survived. The one that did
 * not is `toil_manual_booking_entry`: it asks for 336 hours deliberately --
 * changing how you take bookings is not a weekly nag -- and was re-surfaced
 * after its category's 168.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SECOND BUG, 2026-12-04: VIEWING THE CARD FROZE IT.
 *
 * The question was asked of `last_surfaced_at`, which every dashboard GET
 * stamps. So an owner who opened My Advisor had the next detection dropped
 * here, before `createBatch`, and `restateIfChanged` never ran: the card kept
 * its first wording and amount while the invoices behind it were paid. Live
 * surface counts of 400 to 600 in days are each one more week of that.
 *
 * `BaseDetector.isOnCooldown` had already been corrected for this on
 * 2026-11-15 — an open finding is never on cooldown, and the window runs from
 * `detected_at` — so the two disagreed about one question. Both now call
 * `mayRaiseAgain`, and the cases below cover both halves: the interval that
 * applies, and the open row that overrides it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { InsightPrioritizer } from '../InsightPrioritizer';
import type { DetectionResult } from '../../detectors/types';

const USER = '08456106-aa50-4810-b12c-7ca84102da31';
const HOUR = 60 * 60 * 1000;

/** Detected 200 hours ago: past a 168 cooldown, inside a 336 one. */
const DETECTED_200H_AGO = new Date(Date.now() - 200 * HOUR).toISOString();

/**
 * A client answering the one batched read `applyCooldowns` now issues.
 *
 * No `gte` on a cutoff any more — the window is applied in code by
 * `mayRaiseAgain`, so the query just returns the newest row per detector and
 * the rule decides. `status` is what distinguishes a finished finding from one
 * the owner is still looking at.
 */
function clientSeeingInsight(row: { status: string; detected_at: string } | null) {
  return {
    from: () => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        order: () => builder,
        then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
          resolve({
            data: row ? [{ detector_id: 'toil_manual_booking_entry', ...row, created_at: row.detected_at }] : [],
            error: null,
          }),
      };
      return builder;
    },
  };
}

const detection = (cooldownHours: number | undefined): DetectionResult =>
  ({
    detectorId: 'toil_manual_booking_entry',
    category: 'operations',
    severity: 'low',
    cooldownHours,
  }) as unknown as DetectionResult;

/** `applyCooldowns` is private and is the whole subject of this file. */
const applyCooldowns = (
  prioritizer: InsightPrioritizer,
  insights: Array<{ detection: DetectionResult }>
) =>
  (prioritizer as unknown as {
    applyCooldowns: (u: string, i: unknown[]) => Promise<unknown[]>;
  }).applyCooldowns(USER, insights);

describe('applyCooldowns', () => {
  it('keeps a card suppressed inside the detector’s own longer cooldown', async () => {
    /*
     * THE FIRST BUG. Operations maps to 168 hours; this detector asks for 336.
     * At 200 hours since it was raised the category map would let it through
     * and the detector would not.
     */
    const prioritizer = new InsightPrioritizer(
      clientSeeingInsight({ status: 'resolved', detected_at: DETECTED_200H_AGO }) as never
    );

    const kept = await applyCooldowns(prioritizer, [{ detection: detection(336) }]);

    expect(kept).toHaveLength(0);
  });

  it('lets it through once its own cooldown has passed', async () => {
    const prioritizer = new InsightPrioritizer(
      clientSeeingInsight({ status: 'resolved', detected_at: DETECTED_200H_AGO }) as never
    );

    const kept = await applyCooldowns(prioritizer, [{ detection: detection(168) }]);

    expect(kept).toHaveLength(1);
  });

  it('falls back to the category map when a detector declares nothing', async () => {
    /*
     * The field is optional on a DetectionResult, and an older row in flight
     * will not carry it. Falling back is what keeps this change from being a
     * behaviour cliff for anything already queued.
     */
    const prioritizer = new InsightPrioritizer(
      clientSeeingInsight({ status: 'resolved', detected_at: DETECTED_200H_AGO }) as never
    );

    const kept = await applyCooldowns(prioritizer, [{ detection: detection(undefined) }]);

    // operations = 168, and 200 hours have passed.
    expect(kept).toHaveLength(1);
  });

  it('never suppresses a detection whose card is still open, however long the cooldown', async () => {
    /*
     * THE SECOND BUG, pinned. A card the owner can see must be re-evaluated so
     * `restateIfChanged` can correct its figures. Detected one hour ago, well
     * inside a 336-hour window, and still let through because it is open.
     */
    const prioritizer = new InsightPrioritizer(
      clientSeeingInsight({
        status: 'viewed',
        detected_at: new Date(Date.now() - 1 * HOUR).toISOString(),
      }) as never
    );

    const kept = await applyCooldowns(prioritizer, [{ detection: detection(336) }]);

    expect(kept).toHaveLength(1);
  });

  it('evaluates when there is no history to be on cooldown from', async () => {
    const prioritizer = new InsightPrioritizer(clientSeeingInsight(null) as never);

    const kept = await applyCooldowns(prioritizer, [{ detection: detection(336) }]);

    expect(kept).toHaveLength(1);
  });
});
