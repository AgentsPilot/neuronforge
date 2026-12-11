/**
 * The Needs-you card, the advisor card and the briefing take their handler
 * from the one resolver, and cannot disagree about it (J-R4 acceptance).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO HALVES.
 *
 *   wiring     each surface reaches the same function with the same facts:
 *              the gaps route loads the facts once, resolves its rows from
 *              them, hands them to `findGaps` (which the briefing also calls),
 *              and sends every job's answer to the advisor card, which reads
 *              the answer for its own job rather than working one out.
 *
 *   behaviour  over a fixture that switches every job's chasers and agents on
 *              and off, the three surfaces agree: the advisor's job answer is
 *              exactly the Needs-you answer for the job; no Needs-you row is
 *              marked handled when the job has no automatic sender; and the
 *              briefing never withholds a gap the advisor would call the
 *              owner's.
 *
 * Per-entity answers may be narrower than the job's (a chaser that has
 * finished with ONE invoice hands that row back while still owning the job),
 * which is why the row assertion is an implication and not an equality.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { OPERATIONAL_AUTOMATIONS, type OperationalAutomationId } from '@/lib/business-os/gaps/automations';
import { AUTOMATION_AGENTS } from '@/lib/business-os/automations/catalog';
import type { GapId } from '@/lib/business-os/gaps/types';
import { JOB_IDS, type JobId } from '../jobs';
import { sendersForJob } from '../senderOrder';
import {
  agentHandlingGap,
  jobHandlers,
  whoHandles,
  type HandlerFacts,
} from '../whoHandles';

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');
const strip = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

function facts(on: OperationalAutomationId[], agents: string[]): HandlerFacts {
  const liveAgents = new Map(agents.map(id => [id, 30] as [string, number]));
  const coverageByGap = new Map<GapId, number>();
  for (const agent of AUTOMATION_AGENTS) {
    if (agent.coversGap && liveAgents.has(agent.id)) coverageByGap.set(agent.coversGap, 30);
  }
  return { readState: 'ok', chasersOn: on, overdueMilestones: null, liveAgents, coverageByGap, claims: [] };
}

/** Every on/off combination of one job's chasers and agents. */
function statesFor(jobId: JobId): HandlerFacts[] {
  const { chasers, agents } = sendersForJob(jobId);
  const ids = [...chasers.map(c => `c:${c.id}`), ...agents.map(a => `a:${a.id}`)];
  const states: HandlerFacts[] = [];
  for (let mask = 0; mask < 1 << ids.length; mask += 1) {
    const chosen = ids.filter((_, i) => mask & (1 << i));
    states.push(
      facts(
        chosen.filter(id => id.startsWith('c:')).map(id => id.slice(2) as OperationalAutomationId),
        chosen.filter(id => id.startsWith('a:')).map(id => id.slice(2))
      )
    );
  }
  return states;
}

/** The gaps a job's senders clear. */
function gapsOf(jobId: JobId): string[] {
  const gaps = new Set<string>();
  for (const chaser of OPERATIONAL_AUTOMATIONS.filter(c => c.jobId === jobId)) {
    if (chaser.gapId) gaps.add(chaser.gapId);
    for (const extra of chaser.alsoGapIds ?? []) gaps.add(extra);
  }
  for (const agent of AUTOMATION_AGENTS.filter(a => a.jobId === jobId)) {
    if (agent.coversGap) gaps.add(agent.coversGap);
  }
  return [...gaps];
}

const automatic = (handler: string | undefined) => handler === 'chaser' || handler === 'agent';

describe('behaviour, over every job', () => {
  it.each(JOB_IDS)('%s: the advisor answer is the Needs-you answer for the job', jobId => {
    for (const state of statesFor(jobId)) {
      expect(jobHandlers(state)[jobId]).toEqual(whoHandles(jobId, {}, state));
    }
  });

  it.each(JOB_IDS)('%s: no row is handled when the job has no automatic sender', jobId => {
    for (const state of statesFor(jobId)) {
      const jobLevel = jobHandlers(state)[jobId]?.handler;
      for (const claim of ['chaser', 'agent', null] as const) {
        const row = whoHandles(jobId, { claim }, state).handler;
        if (!automatic(jobLevel)) expect(`${jobId}:${claim}:${row}`).toBe(`${jobId}:${claim}:owner`);
      }
    }
  });

  it.each(JOB_IDS)('%s: the briefing never withholds a gap the advisor calls the owner', jobId => {
    for (const state of statesFor(jobId)) {
      const jobLevel = jobHandlers(state)[jobId]?.handler;
      for (const gapId of gapsOf(jobId)) {
        if (agentHandlingGap(gapId, state) !== null) {
          expect(`${jobId}:${gapId}:${jobLevel}`).not.toBe(`${jobId}:${gapId}:owner`);
        }
      }
    }
  });
});

describe('wiring: one load, one resolver, every surface', () => {
  const route = strip(read('app/api/business-os/gaps/route.ts'));
  const findGaps = strip(read('lib/business-os/gaps/findGaps.ts'));
  const card = strip(read('components/business-os/insight/InsightAdvisorCard.tsx'));
  const dashboard = strip(read('components/business-os/insight/LiveDashboard.tsx'));
  const page = strip(read('app/business-os/page.tsx'));
  const briefing = strip(read('lib/business-os/briefing/BriefingFactsService.ts'));
  const state = strip(read('lib/business-os/insight/state/buildBusinessState.ts'));

  it('the gaps route loads the facts once and uses them for every answer it gives', () => {
    expect(route.match(/loadHandlerFacts\(/g)).toHaveLength(1);
    expect(route).toMatch(/hideWhatAgentsHandle: true,\s*handlerFacts,/);
    /* Slice 7 (task 7.7, A2-R4): the row also names its invoice, so a chase held
       for the owner's OK reads as hers. Still the same facts and the same claim. */
    expect(route).toMatch(
      /whoHandles\(\s*'invoice_chase',\s*\{ claim: item\.handledBy \?\? null, \.\.\.\(item\.entityId \? \{ entityId: item\.entityId \} : \{\}\) \},\s*handlerFacts\s*\)/
    );
    expect(route).toMatch(/handlers: jobHandlers\(handlerFacts\)/);
  });

  it('findGaps withholds by the resolver agent half, from the same facts', () => {
    expect(findGaps).toMatch(/options\.handlerFacts \?\? \(await loadHandlerFacts\(userId\)\)/);
    expect(findGaps).toMatch(/agentHandlingGap\(definition\.id, facts\)/);
  });

  it('the briefing reads it through findGaps', () => {
    expect(briefing).toMatch(/hideWhatAgentsHandle: true/);
  });

  it('the advisor card reads the answer for its job, handed down from the gaps payload', () => {
    expect(page).toMatch(/setJobHandlers\(/);
    expect(page).toMatch(/handlers=\{jobHandlers\}/);
    expect(dashboard).toMatch(/handlers=\{handlers\}/);
    expect(card).toMatch(/const jobHandler = insightJob \? handlers\?\.\[insightJob\] : undefined;/);
  });

  it('the snapshot loads the facts once, in its batch', () => {
    expect(state.match(/loadHandlerFacts\(/g)).toHaveLength(1);
    expect(state).not.toMatch(/agentCoverage\(/);
  });
});
