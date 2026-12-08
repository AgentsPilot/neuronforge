/**
 * What the advisor is allowed to do on its own, declared per action.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A REGISTRY AND NOT A FLAG
 *
 * The advisor's action surface already exists — `installAutomation`,
 * `pauseAutomation`, `resumeAutomation`, `runAutomationNow`,
 * `configureAutomation`, `updateAgentSchedule`, `removeAutomation`, plus the
 * operational permissions and `enqueueInsightActions`. All of them are plain
 * service functions taking a `userId`, and the card already calls several.
 *
 * What was missing is the CEILING. Autonomy was going to arrive as "the
 * advisor can now act", which is a single switch over a set of actions whose
 * blast radii differ by orders of magnitude: moving a chaser's stop day from 60
 * to 45 changes a number on one row, and `enqueueInsightActions` writes to
 * real clients.
 *
 * So each action declares its own highest permitted rung. v1 ships with nothing
 * above `act_on_approval`, and raising one later is an edit to this table
 * rather than a change to any call site — which is the whole point.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS DOES NOT DO
 *
 * It does not grant anything. Nothing here bypasses `requiresConfirmation`, the
 * `movesMoney` refusal in `MutateExecutor`, quiet hours, `maxFanout`, or
 * `dedupe_key`. Those are the runtime's guards and they apply regardless; this
 * is a ceiling ON TOP of them, never a key past them.
 *
 * In particular: `requiresConfirmation` in the BizQL catalog is enforced only
 * in the chat route. On an agent path it describes intention, not a guarantee,
 * so the advisor's own confirmation is this table plus the card — and must
 * never be assumed to come from there.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/act/actionCeilings
 */

/**
 * How far an action may go without a person.
 *
 * `recommend`        the advisor may say it; a person does it elsewhere
 * `act_on_approval`  one click, with the scope stated BEFORE the click
 * `act_within_limit` the advisor may do it unprompted, up to a stated bound
 * `act_freely`       no bound. Reserved for things with no outward effect.
 */
export type AutonomyRung =
  | 'recommend'
  | 'act_on_approval'
  | 'act_within_limit'
  | 'act_freely';

const RUNG_ORDER: Record<AutonomyRung, number> = {
  recommend: 0,
  act_on_approval: 1,
  act_within_limit: 2,
  act_freely: 3,
};

/**
 * The highest rung switched on anywhere, today.
 *
 * v1 ships at `act_on_approval`. Nothing acts unprompted, whatever a given
 * action's own ceiling says — so an action declared `act_within_limit` below is
 * a statement about where it could go, not about what it does now.
 */
export const AUTONOMY_IN_FORCE: AutonomyRung = 'act_on_approval';

export interface ActionCeiling {
  /** The highest rung this action may EVER reach. */
  ceiling: AutonomyRung;
  /**
   * What a person is told before they approve it, as a translation key.
   *
   * Mandatory, and the reason is the plan's AC-2: the scope must be stated
   * before the click, never after. A key rather than a sentence because this is
   * owner-facing and the server has no reader whose language it could know.
   */
  scopeKey: string;
  /** Does running this write to a CLIENT? The one distinction that matters most. */
  reachesClients: boolean;
}

/**
 * Every action the advisor can take, and how far each may go.
 *
 * Adding an action without an entry here should be impossible to miss: the
 * lookup below returns `recommend` for anything unlisted, which is the safe
 * direction — an unknown action is one nobody has reasoned about, so it may be
 * suggested and not performed.
 */
export const ACTION_CEILINGS: Record<string, ActionCeiling> = {
  /*
   * Installing an agent. Writes no client message by itself — the agent's own
   * first run does that, on the cadence the owner picks in the same dialog.
   */
  install_automation: {
    ceiling: 'act_on_approval',
    scopeKey: 'advisor.scope.install_automation',
    reachesClients: false,
  },

  /*
   * Changing a window. The prescription the coverage bands make possible:
   * "two invoices are past day 60 — move the chaser to day 90".
   *
   * `act_within_limit` as a CEILING because it is reversible, bounded by
   * `SCHEDULE_RANGE` / `STOP_RANGE`, and touches one column on one row. It
   * still runs at `act_on_approval` today, because AUTONOMY_IN_FORCE says so.
   */
  update_agent_schedule: {
    ceiling: 'act_within_limit',
    scopeKey: 'advisor.scope.update_agent_schedule',
    reachesClients: false,
  },

  /* Restarting something the owner already chose, after it stopped. */
  resume_automation: {
    ceiling: 'act_on_approval',
    scopeKey: 'advisor.scope.resume_automation',
    reachesClients: false,
  },

  /*
   * Pausing. A ceiling of `act_within_limit` is tempting — stopping a thing is
   * safer than starting it — and it is wrong: an agent paused without the owner
   * knowing is work silently not happening, which is the failure mode
   * `gaps/coverage.ts` calls the worst this module can produce.
   */
  pause_automation: {
    ceiling: 'act_on_approval',
    scopeKey: 'advisor.scope.pause_automation',
    reachesClients: false,
  },

  /* Asking for a run now. Sets `next_run`; the scheduler executes. */
  run_automation_now: {
    ceiling: 'act_on_approval',
    scopeKey: 'advisor.scope.run_automation_now',
    reachesClients: false,
  },

  configure_automation: {
    ceiling: 'act_on_approval',
    scopeKey: 'advisor.scope.configure_automation',
    reachesClients: false,
  },

  /*
   * Removing one. Soft delete, so the run history outlives the decision — but
   * it is still the owner's estate and never ours to dismantle.
   */
  remove_automation: {
    ceiling: 'act_on_approval',
    scopeKey: 'advisor.scope.remove_automation',
    reachesClients: false,
  },

  /*
   * Flipping a standing permission. `chase_invoices_enabled` GATES
   * `sendInvoiceChase`, so switching it on is consenting to client messages
   * even though this call writes a boolean.
   */
  set_operational_permission: {
    ceiling: 'act_on_approval',
    scopeKey: 'advisor.scope.set_operational_permission',
    reachesClients: true,
  },

  /*
   * ⚠️ THE ONE THAT WRITES TO PEOPLE.
   *
   * Capped at `act_on_approval` FOR EVER, not just today. Everything else here
   * changes a setting; this sends messages to named clients, and no amount of
   * confidence in a conclusion justifies doing that unasked. The runtime's own
   * guards still apply underneath — 25-item cap, day-scoped `dedupe_key`,
   * quiet hours 22:00 to 08:00 — and this ceiling sits above all of them.
   */
  enqueue_insight_actions: {
    ceiling: 'act_on_approval',
    scopeKey: 'advisor.scope.enqueue_insight_actions',
    reachesClients: true,
  },
};

/**
 * How far this action may go right now.
 *
 * The lower of its own ceiling and what is switched on globally, so neither can
 * be raised by accident alone. An unknown action returns `recommend`: nobody
 * has reasoned about it, so it may be suggested and not performed.
 */
export function permittedRung(action: string): AutonomyRung {
  const declared = ACTION_CEILINGS[action];
  if (!declared) return 'recommend';

  return RUNG_ORDER[declared.ceiling] <= RUNG_ORDER[AUTONOMY_IN_FORCE]
    ? declared.ceiling
    : AUTONOMY_IN_FORCE;
}

/** May the advisor perform this without asking? Today: never. */
export function mayActUnprompted(action: string): boolean {
  return RUNG_ORDER[permittedRung(action)] >= RUNG_ORDER['act_within_limit'];
}

/**
 * The action a standing advisor rule performs on each run.
 *
 * An `insight_automations` row is "run this detector on a clock and queue
 * client messages from what it finds", with no person present on any run.
 * `AutomationManager.runAutomation` refuses it by this rung.
 */
export const STANDING_RULE_ACTION = 'enqueue_insight_actions';

/**
 * Would a standing advisor rule ever run, at the rung in force today?
 *
 * ───────────────────────────────────────────────────────────────────────────
 * Today: no. `enqueue_insight_actions` is capped at `act_on_approval` for
 * ever, and a standing rule acts with nobody watching, so every
 * `insight_automations` row is skipped on every run.
 *
 * Asked BEFORE such a row is written (Learning Loop Phase A, A0-R7 / A0-R8):
 * the insights route refuses the `automate` action with 409 and writes
 * nothing, and the advisor card does not offer the old "automate" path at
 * all. Before this, the card wrote a row the rung would always refuse and then
 * told the owner "I'll keep an eye on this", which was untrue.
 *
 * Pure and dependency-free, so the browser card and the server route ask the
 * same function.
 * ───────────────────────────────────────────────────────────────────────────
 */
export function standingRulesMayRun(): boolean {
  return mayActUnprompted(STANDING_RULE_ACTION);
}

/** The key for the sentence a person reads before approving. */
export function scopeKeyFor(action: string): string | null {
  return ACTION_CEILINGS[action]?.scopeKey ?? null;
}
