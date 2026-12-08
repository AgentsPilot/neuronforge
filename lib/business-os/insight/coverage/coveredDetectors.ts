/**
 * Which detectors are reporting work an agent is already doing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE JOIN IS ON THE PROCESS, NOT THE DETECTOR
 *
 * Not a choice made here — `automations/types.ts` states it: fourteen detectors
 * map to four processes, an automation answers a PROCESS, and "that is why the
 * join is on the PROCESS and not the detector". The chain already exists in
 * three registries and has never been walked end to end:
 *
 *   detectorId  --answersDetectors--->  AutomationAgent      (the direct claim)
 *   detectorId  --DETECTOR_TO_PROCESS-->  processId            (else the process)
 *   processId   --answersProcess------->  AutomationAgent
 *   automationId --AutomationCoverage-->  is it covered, and to what day
 *
 * `answersDetectors` is the declared escape hatch for where the process is too
 * coarse, and it is honoured first: `send_followup_nudge` carries four
 * different intents, and a lapsed client needs marketing consent that a stalled
 * lead does not.
 *
 * ⚠️ THE LAST HOP USED TO BE THE AGENT'S GAP, AND THAT BROKE THE HATCH.
 *
 * The chain ended `agent --coversGap--> GapId --AgentCoverage--> covered?`, so
 * an agent with no `coversGap` resolved to null no matter how plainly it had
 * named the detector — and in the catalogue the agents WITH
 * `answersDetectors` are precisely the ones WITHOUT a gap. All four of them.
 * The hatch could never fire, `rebook_quiet_clients` was reported as covering
 * nothing on an account where it was active and scheduled, and one agent of
 * seven reached a card. Coverage is now keyed by the automation, and the gap
 * is a derived view for the callers that want one.
 *
 * ⚠️ `offeredFromInsight: false` is respected by `automationForProcess`, which
 * exists because an agent naming no detectors became the fallback for its whole
 * process and offered to chase quotes for contacts who had never been sent one.
 *
 * Kept out of `InsightPrioritizer` so that class stays free of the registries,
 * and kept out of `splitByCoverage` so that stays pure.
 *
 * ⚠️ THIS IS THE OFFER AND RANKING JOIN, NOT "WHO OWNS THE JOB".
 *
 * Learning Loop Phase A slice 4 gave every chaser, agent and process a
 * `jobId`, and "who handles this job" is now one resolver
 * (`lib/business-os/jobs/whoHandles`), which the advisor card reads to decide
 * whether it may offer a send (J-R6). This module still joins on the agent's
 * declared `answersDetectors` / `answersProcess`, deliberately unchanged:
 * moving it onto `jobId` would change which cards are demoted (the ×0.4
 * covered damp) and what `process_parameters.handled_by` says, and slice 4
 * must not move ranking. It never read `coversProcess`, so its removal does
 * not touch it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/coverage/coveredDetectors
 */

import { AUTOMATION_AGENTS, automationForProcess } from '@/lib/business-os/automations/catalog';
import { DETECTOR_TO_PROCESS } from '@/lib/business-os/insight/kernel/TriggerableProcesses';
import type { AutomationCoverage } from '@/lib/business-os/gaps/coverage';

/**
 * The gap an agent would be covering if it acted on this detector's finding.
 *
 * Null when nothing could: a detector with no paired process is advice, and
 * advice has nothing to be covered by.
 */
export function gapCoveringDetector(detectorId: string): string | null {
  return automationCoveringDetector(detectorId)?.coversGap ?? null;
}

/**
 * The AUTOMATION that would be covering this detector's finding, or null.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE FIX: RESOLVE TO THE AGENT, NOT TO ITS GAP.
 *
 * `gapCoveringDetector` used to BE this lookup and returned a `GapId`, so its
 * `answersDetectors` branch read:
 *
 *     if (named?.coversGap) return named.coversGap;
 *
 * which falls through for any agent that declares `answersDetectors` and no
 * `coversGap` — which is four of the seven in the catalogue, and all four of
 * the ones the branch exists to serve. The documented "declared escape hatch,
 * honoured first" could not fire at all. `rebook_quiet_clients` is active on
 * the reporting account, names three detectors outright, and was reported as
 * covering nothing.
 *
 * Resolving to the automation keeps the same precedence (the specific claim
 * first, the process second) and loses nothing: `gapCoveringDetector` is now a
 * view onto this for the callers that genuinely want a gap.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function automationCoveringDetector(detectorId: string) {
  /*
   * The specific claim first. An agent that names this detector outright is a
   * better answer than the one that merely answers its whole process.
   */
  const named = AUTOMATION_AGENTS.find(
    automation => automation.answersDetectors?.includes(detectorId)
  );
  if (named) return named;

  const processId = DETECTOR_TO_PROCESS[detectorId];
  if (!processId) return null;

  return automationForProcess(processId) ?? null;
}

/**
 * Of these detectors, the ones whose work a living agent is handling.
 *
 * An empty coverage map yields an empty set, which is the open direction: when
 * we cannot tell what is covered, nothing is, and every finding keeps its full
 * rank. A demoted card can fall off the end of the list and never be seen.
 */
export function coveredDetectorIds(
  detectorIds: readonly string[],
  coverage: AutomationCoverage
): ReadonlySet<string> {
  const covered = new Set<string>();
  if (coverage.size === 0) return covered;

  for (const detectorId of detectorIds) {
    const automation = automationCoveringDetector(detectorId);
    if (automation && coverage.has(automation.id)) covered.add(detectorId);
  }

  return covered;
}

/**
 * How many days of this detector's work an agent covers, or null.
 *
 * The figure `splitByCoverage` needs, and the one that lets a card say "day 60"
 * truthfully — it is the owner's own `stop_after_days`, resolved upstream by
 * `agentCoverage` through `planInputs`, never a constant in this module.
 */
export function coveredToDayForDetector(
  detectorId: string,
  coverage: AutomationCoverage
): number | null {
  const automation = automationCoveringDetector(detectorId);
  if (!automation) return null;

  return coverage.get(automation.id) ?? null;
}

/**
 * The agents already handling these findings, named in the owner's language.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE NARRATOR NEEDS THIS AND NOT JUST THE SCORE
 *
 * Coverage has only ever changed RANK. A finding an agent is handling sinks
 * down the list, and the card at the top still says "start by contacting each
 * of them". On the reporting account that produced a correlated card telling an
 * owner to re-contact seven cold leads and six stuck contacts by hand, while
 * two of her own agents — `follow_up_stalled_deals` and `rebook_quiet_clients`,
 * both answering `send_followup_nudge` — were doing exactly that work on a
 * schedule she had set.
 *
 * The plan's rule is one line: never tell the owner to do work the coverage
 * face reports as covered. A prompt cannot honour a rule it is not given the
 * facts for, so the facts come from here.
 *
 * Names rather than ids, because they go into owner-facing prose. Resolved
 * through the same dictionary `install.ts` uses, so a card and the agent list
 * call the same agent the same thing.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function coveringAgentNames(
  detectorIds: readonly string[],
  coverage: AutomationCoverage,
  language: 'en' | 'he' | 'es'
): Promise<string[]> {
  if (coverage.size === 0) return [];

  /*
   * The automations actually covering these findings, by id. Previously this
   * collected GAP ids and then re-derived the agents from them, which meant a
   * gapless agent contributed no name however plainly it had claimed the
   * detector.
   */
  const automationIds = new Set<string>();
  for (const detectorId of detectorIds) {
    const automation = automationCoveringDetector(detectorId);
    if (automation && coverage.has(automation.id)) automationIds.add(automation.id);
  }

  if (automationIds.size === 0) return [];

  const [{ AUTOMATION_AGENTS }, { en }, { he }, { es }] = await Promise.all([
    import('@/lib/business-os/automations/catalog'),
    import('@/lib/business-os/translations/en'),
    import('@/lib/business-os/translations/he'),
    import('@/lib/business-os/translations/es'),
  ]);

  const dictionary = ({ en, he, es } as Record<string, Record<string, string>>)[language] ?? en;

  const names = AUTOMATION_AGENTS.filter(automation =>
    automationIds.has(automation.id)
  ).map(automation => dictionary?.[automation.nameKey] ?? automation.nameKey);

  /* One name per agent, in a stable order, so the prompt is reproducible. */
  return [...new Set(names)].sort();
}
