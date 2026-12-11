/**
 * Which gaps have no chaser working them, so they come back to the owner.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Moved out of `app/api/business-os/gaps/route.ts` unchanged, so it can be
 * tested (a route file may export only its HTTP handlers). The route's own
 * comment above the call still explains WHY visibility follows the switch
 * rather than `blocksOn`.
 *
 * The one addition (Learning Loop Phase A, slice 2, SA ruling W-Q2 and SR-8):
 * an automation that clears no gap (`gapId: null`, the two OQ-15 switches)
 * contributes nothing. Without the skip, a switched-off abandoned-recovery or
 * intake-reminder entry would put `null` in the set; with it, the set is
 * exactly what it was before those two entries existed, whatever their state.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Pure: no repository, no request. The route passes the registry and the
 * owner's answers it has already read.
 *
 * @module lib/business-os/gaps/unmanned
 */

import { hasGap, type OperationalAutomation } from './automations';
import type { GapId } from './types';

/** The owner's answer to one automation, as the gaps route already holds it. */
export interface AutomationAnswer {
  id: string;
  enabled: boolean;
}

/**
 * Every gap a switched-off chaser would otherwise own.
 *
 * An automation absent from `answers` counts as off: the route only lists the
 * automations it offers, and one it did not offer is not working anything.
 */
export function unmannedGapIds(
  registry: readonly OperationalAutomation[],
  answers: readonly AutomationAnswer[]
): Set<GapId> {
  return new Set(
    registry
      .filter(hasGap)
      .filter(automation => !answers.some(a => a.id === automation.id && a.enabled))
      .flatMap(automation => [automation.gapId, ...(automation.alsoGapIds ?? [])])
  );
}
