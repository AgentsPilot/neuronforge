/**
 * Is a robot still going to deal with this, or has it become the owner's again?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE HAND-OFF THIS EXISTS FOR
 *
 * Business OS ships agents that take work off the owner, and the Needs-you card
 * predates them. So the product offered to chase overdue invoices and then told
 * the owner to chase overdue invoices — a card about a job a robot was doing
 * that morning. An owner learns from that: the card is noise, and the next one
 * gets skipped with it.
 *
 * The answer is not "hide a gap because an agent exists". It is a hand-off, and
 * both directions matter equally:
 *
 *     days 1–7    the milestone chaser (days 3 and 7)            card quiet
 *     days 8–60   `chase_overdue_invoices`                       card quiet
 *     day 60+     nobody                                         CARD SHOWS
 *     paused / blocked / dead-lettered / switched off            CARD SHOWS
 *
 * An owner running no automations must see exactly what they see today. An
 * owner whose agent has finished its round, stalled, or been switched off must
 * be TOLD — silence there is the worst outcome this module can produce, worse
 * than a redundant card, because nobody ever discovers it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THERE ARE NO DAY COUNTS IN THIS FILE
 *
 * "Stops after" is the owner's setting. Copy 60 into the gap code and the day
 * they extend the agent to 120, days 60–120 silently lose their card while the
 * agent is still working — the exact bug this module exists to prevent,
 * reintroduced by its own fix.
 *
 * So the end of the window is read per owner, per run, from
 * `planInputs(automation, agentConfig)` — the SAME function that hands the
 * running plan its `stop_after_days`. The agent and the suppression therefore
 * cannot disagree: there is one number and both read it.
 *
 * The START of the window is not read at all, and does not need to be. An
 * invoice three days overdue sits before `chase_overdue_invoices` begins at day
 * seven — but the agent WILL reach it at day seven, so "something is going to
 * act on this again" is already true. Only the far edge can make that false.
 * That is also why no plan JSON is parsed here.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FAILS OPEN, ALWAYS
 *
 * Every unknown resolves to NOT covered, so the card shows. An unreadable agent
 * list, an automation missing from the catalogue, an age we cannot compute: all
 * of them mean the owner is told. Hiding real work is the one outcome worse
 * than showing a redundant row.
 *
 * @module lib/business-os/gaps/coverage
 */

import { createLogger } from '@/lib/logger';
import { agentRepository } from '@/lib/repositories/AgentRepository';
import type { GapId } from './types';

const logger = createLogger({ module: 'BusinessOS', service: 'GapCoverage' });

/**
 * How old an item may be and still be an agent's problem, per gap.
 *
 * Absent means no healthy agent covers that gap — which is the normal case for
 * most businesses and for every gap no agent has claimed.
 */
export type AgentCoverage = ReadonlyMap<GapId, number>;

/** Nothing is covered. The shape a failed read returns, and the honest default. */
export const NO_COVERAGE: AgentCoverage = new Map();

/**
 * The same answer keyed by the AUTOMATION, for consumers that have no gap.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A SECOND VIEW OF ONE DERIVATION, AND NOT A SECOND SYSTEM
 *
 * Coverage was built in two halves that barely touch. This file keys everything
 * on `coversGap`; `insight/coverage/coveredDetectors.ts` keys everything on
 * `answersDetectors`. The catalogue splits almost perfectly along that seam:
 *
 *   coversGap, no answersDetectors    chase_overdue_invoices,
 *                                     follow_up_stalled_deals,
 *                                     assess_refund_requests
 *   answersDetectors, NO coversGap    rebook_quiet_clients,
 *                                     follow_up_new_enquiries,
 *                                     win_back_quiet_clients,
 *                                     recover_abandoned_checkouts
 *
 * So every agent that declares which detectors it answers has no gap, and
 * `gapCoveringDetector` returns null for all of them — its `answersDetectors`
 * branch reads `if (named?.coversGap) return named.coversGap`, which falls
 * through for exactly the agents the branch exists to serve. The documented
 * "escape hatch, honoured first" was inert.
 *
 * Measured on the reporting account: `rebook_quiet_clients` is active and
 * scheduled, declares `answersDetectors: ['conv_pipeline_stuck',
 * 'conv_no_next_step', 'conv_stage_dropoff']`, and was reported as covering
 * nothing. One agent of seven got through, so 3 of 14 cards could say anything
 * about what the platform is doing. The owner asked three times why their
 * cards never mention the agent that chases stuck contacts. This is why.
 *
 * ONE LOOP, TWO KEYS. A gap is how the gaps registry addresses coverage and a
 * detector is how the insight module addresses it; neither is more true. Both
 * maps come out of the same pass over the same agents with the same liveness
 * and stop-rule rules, so they cannot disagree about whether an agent is
 * working — which two independent reads certainly would.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export type AutomationCoverage = ReadonlyMap<string, number>;

/** Both views of one read. */
export interface CoverageByBoth {
  byGap: AgentCoverage;
  byAutomation: AutomationCoverage;
}

/** Nothing is covered, in both views. */
export const NO_COVERAGE_BOTH: CoverageByBoth = {
  byGap: NO_COVERAGE,
  byAutomation: new Map(),
};

/**
 * What this owner's living agents are currently taking care of.
 *
 * Read ONCE per `findGaps` pass and threaded to the gaps that need it, so this
 * costs two queries for a whole dashboard rather than two per item.
 *
 * An agent counts only when it is genuinely going to run again:
 *
 *   · installed and not deleted            — `findScheduled` already filters this
 *   · `status === 'active'`                — a paused agent does nothing
 *   · `schedule_enabled`                   — nor does one with its schedule off
 *   · not dead-lettered                    — a run the queue gave up on is not work
 *
 * The last one matters most and is the easiest to forget: an agent that failed
 * five times and was abandoned looks installed and active from every column.
 * `deadLetteredRuns` is the same reader the agents list uses, imported rather
 * than reimplemented so the two can never disagree about what "stopped" means.
 */
export async function agentCoverage(userId: string): Promise<AgentCoverage> {
  return (await coverageByBoth(userId)).byGap;
}

/**
 * Coverage keyed BOTH ways, from one pass. See `AutomationCoverage`.
 *
 * `agentCoverage` is now a thin view onto this, so the gaps registry keeps its
 * exact signature and the insight module gains the key it actually needs.
 */
export async function coverageByBoth(userId: string): Promise<CoverageByBoth> {
  return (await coverageByBothWithState(userId)).coverage;
}

/**
 * The same read, saying whether it was readable.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE RESOLVER NEEDS THE DIFFERENCE (Learning Loop Phase A slice 4).
 *
 * `coverageByBoth` fails open by returning "nothing covered", which is right
 * for the cards that read it and wrong for the "who handles this" resolver:
 * "no agent is working this" and "we could not tell" are different answers
 * there, and from slice 5 the second one must stop an automatic send rather
 * than let it through. So this returns the same coverage plus `readable`, and
 * `coverageByBoth` is now this with the flag dropped: one read, two views,
 * nothing else changed for its callers.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function coverageByBothWithState(
  userId: string
): Promise<{ coverage: CoverageByBoth; readable: boolean }> {
  try {
    const { data: agents, error } = await agentRepository.findScheduled(userId);

    if (error) {
      /* Fails OPEN. We cannot tell what is covered, so nothing is. */
      logger.warn({ err: error, userId }, 'Could not read agents; treating nothing as covered');
      return { coverage: NO_COVERAGE_BOTH, readable: false };
    }

    const live = (agents ?? []).filter(
      agent =>
        agent.status === 'active' &&
        (agent as { schedule_enabled?: boolean | null }).schedule_enabled !== false
    );
    if (live.length === 0) return { coverage: NO_COVERAGE_BOTH, readable: true };

    const [{ AUTOMATION_AGENTS }, { planInputs, deadLetteredRuns }] = await Promise.all([
      import('@/lib/business-os/automations/catalog'),
      import('@/lib/business-os/automations/install'),
    ]);

    /* One read for every agent, like the agents list does. */
    const stopped = await deadLetteredRuns(live.map(agent => agent.id));

    const out = new Map<GapId, number>();
    const byAutomation = new Map<string, number>();

    for (const agent of live) {
      if (stopped.has(agent.id)) continue;

      const config = (agent.agent_config ?? {}) as Record<string, Record<string, unknown>>;
      const automationId = config.business_os_automation?.id;
      if (!automationId) continue;

      const automation = AUTOMATION_AGENTS.find(entry => entry.id === String(automationId));
      /*
       * NO `coversGap` REQUIREMENT HERE ANY MORE.
       *
       * This used to `continue` on a missing gap, which silently dropped every
       * agent that addresses detectors instead of gaps — four of the seven in
       * the catalogue, including `rebook_quiet_clients`. The gap is now only
       * needed to write the GAP view; the automation view needs just the id.
       */
      if (!automation) continue;

      /*
       * THE OWNER'S OWN NUMBER, through the function the plan uses.
       *
       * `planInputs` returns the stop rule the way a PLAN spends it — negative,
       * because the plan uses it as a date offset ("anything newer than today
       * minus N"). Here it is an age, so the magnitude is what matters.
       *
       * An automation with no stop rule covers nothing by age: there is no far
       * edge to be inside of, and inventing one here would be the hardcode this
       * module refuses.
       */
      const { stop_after_days: offset } = planInputs(automation, agent.agent_config ?? null);
      if (typeof offset !== 'number' || !Number.isFinite(offset)) continue;

      const lastDay = Math.abs(offset);
      if (lastDay <= 0) continue;

      /* Two agents on one gap: the longer window wins, because either of them
         acting is enough to make the card wrong. The same rule for the
         automation view, where a duplicate is the same automation installed
         twice. */
      const knownForAutomation = byAutomation.get(automation.id);
      byAutomation.set(
        automation.id,
        knownForAutomation === undefined ? lastDay : Math.max(knownForAutomation, lastDay)
      );

      if (automation.coversGap) {
        const known = out.get(automation.coversGap);
        out.set(automation.coversGap, known === undefined ? lastDay : Math.max(known, lastDay));
      }
    }

    return { coverage: { byGap: out, byAutomation }, readable: true };
  } catch (err) {
    logger.error({ err, userId }, 'Coverage read failed; treating nothing as covered');
    return { coverage: NO_COVERAGE_BOTH, readable: false };
  }
}

/**
 * Will an agent still act on something this old?
 *
 * `ageDays` is how long the item has been the kind of stuck this gap reports —
 * days overdue for an invoice, days since a quote went out. Anything younger
 * than an agent's starting point is still covered, because the agent reaches it
 * later; see the note at the top of this file.
 *
 * A negative or unreadable age is NOT covered: an item we cannot place in time
 * is one we must not hide.
 */
export function coveredByAgent(
  coverage: AgentCoverage,
  gapId: GapId,
  ageDays: number
): boolean {
  if (!Number.isFinite(ageDays)) return false;

  const lastDay = coverage.get(gapId);
  if (lastDay === undefined) return false;

  return ageDays <= lastDay;
}
