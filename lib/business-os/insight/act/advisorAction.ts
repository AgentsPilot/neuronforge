/**
 * The gate between a conclusion and an action.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `actionCeilings.ts` declares how far each action may go. This is the part
 * that refuses — because a ceiling nothing consults is a comment.
 *
 * There is exactly one kind of question worth asking here, and it is not "may
 * this user do this": the routes already settle that with `getUser`. It is
 * **may this happen with nobody watching.** Every action the advisor offers
 * arrives through a click today, which satisfies `act_on_approval` by
 * construction, so the only path that needs a guard is the one with no click in
 * it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT WAS ONE ROW AWAY FROM HAPPENING
 *
 * `AutomationManager.runDueAutomations` runs from `/api/cron/insight-automations`
 * EVERY FIVE MINUTES in production (`vercel.json`), reads `insight_automations`,
 * and for each due row runs its detector and calls `enqueueInsightActions` —
 * which writes messages to named clients. No person is involved at any point.
 *
 * `insight_automations` holds 0 rows, so nothing has ever happened. That is the
 * whole of what stands between the platform and unapproved client messages on a
 * five-minute cadence: an empty table. And `enqueue_insight_actions` is the one
 * action `ACTION_CEILINGS` caps at `act_on_approval` PERMANENTLY, with the
 * reason written out — "this sends messages to named clients, and no amount of
 * confidence in a conclusion justifies doing that unasked".
 *
 * So the lane was not merely dead, it disagreed with the policy. This refuses
 * it by rung rather than by emptiness.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FAIL DIRECTION: REFUSE.
 *
 * An unlisted action returns `recommend` from `permittedRung`, which is below
 * every acting rung, so an action nobody has reasoned about is refused rather
 * than allowed. That is the opposite of the usual default in this module —
 * coverage fails open, offers fail toward not-asking — and deliberately: the
 * cost of a missing card is a card nobody saw, and the cost of an unreasoned
 * action is a message a client did see.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/act/advisorAction
 */

import { createLogger } from '@/lib/logger';
import { AUTONOMY_IN_FORCE, mayActUnprompted, permittedRung } from './actionCeilings';

const logger = createLogger({ module: 'InsightAdvisorAction' });

/** Why an action was not taken, in a form a caller can report. */
export interface ActionRefusal {
  /** Stable, for a log or a run record. Never shown to an owner. */
  code: 'beyond_autonomy_ceiling';
  action: string;
  /** How far this action may go right now. */
  permitted: string;
  /** The rung switched on globally, for the log line. */
  inForce: string;
}

/**
 * May this action run with no person present?
 *
 * Returns a refusal to report, or null to proceed. Callers must treat a
 * refusal as a SKIP rather than a failure: nothing is broken, the action simply
 * requires an approval that no cron can give.
 */
export function refuseUnpromptedAction(action: string): ActionRefusal | null {
  if (mayActUnprompted(action)) return null;

  const refusal: ActionRefusal = {
    code: 'beyond_autonomy_ceiling',
    action,
    permitted: permittedRung(action),
    inForce: AUTONOMY_IN_FORCE,
  };

  logger.warn(
    refusal,
    'Refusing an unprompted action: its ceiling requires a person to approve it'
  );

  return refusal;
}
