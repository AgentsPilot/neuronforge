/**
 * Who handles this job, for this entity, right now (J-R4, J-R5).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE ANSWER, READ BY EVERY SURFACE.
 *
 * The Needs-you card, the advisor card and the briefing each had their own
 * opinion about whether something was being handled: the gap's `handledBy`,
 * the advisor's `coversProcess` join, and `findGaps`' coverage filter. They
 * agreed most of the time, and the times they did not were the times an owner
 * was told something was handled when nothing would run (audit finding 2).
 *
 * This is the one answer. `coverage.ts` (`coverageByBoth`) and the gap's
 * per-entity `handledBy` are its INPUTS, not parallel answers. From slice 5
 * the send gate asks it too.
 *
 * TWO MEANINGS OF "CANNOT TELL", BOTH KEPT (SA ruling R-3).
 *
 *   display  unknown → `owner`: the item shows. Never hide work.   (here)
 *   send     unknown → no automatic send, the row is deferred.     (slice 5)
 *
 * PURE. The facts are loaded once per request or run by `loadHandlerFacts`
 * (server-only) and handed in; this module reads nothing, so the guards, the
 * tests and the browser can all call it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/whoHandles
 */

import {
  automationById as chaserById,
  type OperationalAutomationId,
} from '@/lib/business-os/gaps/automations';
import { AUTOMATION_AGENTS, automationById as agentById } from '@/lib/business-os/automations/catalog';
import type { AutomationAgent } from '@/lib/business-os/automations/types';
import type { GapId } from '@/lib/business-os/gaps/types';
import { JOB_IDS, type JobId, type SenderId } from './jobs';
import {
  gatingChaserOff,
  invoiceChaseOrder,
  sendersForJob,
  windowForDay,
} from './senderOrder';

const DAY_MS = 86_400_000;

/**
 * Everything the resolver needs about one business, read once.
 *
 * Maps rather than records because the inputs (`coverageByBoth`) are maps;
 * `jobHandlers` turns the answers into plain JSON for the browser.
 */
export interface HandlerFacts {
  /** `unknown` when any part could not be read. Then every answer is `owner`. */
  readState: 'ok' | 'unknown';
  /** The chasers the owner has switched on. Absent from the list means off. */
  chasersOn: readonly OperationalAutomationId[];
  /** `payment_overdue_reminder_days` as stored; null means the default. */
  overdueMilestones: number[] | null;
  /**
   * Agents that will run again (active, scheduled, not dead-lettered), keyed
   * by automation id, each with the owner's stop rule in days.
   * `coverageByBoth().byAutomation`, unchanged.
   */
  liveAgents: ReadonlyMap<string, number>;
  /** The same pass keyed by gap (`coverageByBoth().byGap`), for the gap
      definitions that take coverage as their third argument. */
  coverageByGap: ReadonlyMap<GapId, number>;
  /**
   * The live HOLDS of this business (Learning Loop Phase A slice 7, task 7.7):
   * one (job, entity) per send waiting for the owner's OK. A held entity is
   * the owner's (A2-R4): no automatic sender may send for it while the owner
   * decides. Live pass claims are not carried here: the gate reads them through
   * the claim RPC itself (S5a-D11), and nothing displays them.
   */
  claims: readonly HandlerClaim[];
}

/** One live hold, as the resolver reads it. */
export interface HandlerClaim {
  kind: 'hold';
  jobId: JobId;
  entityId: string;
}

/** What a failed read hands every surface: nothing is known, so the owner. */
export function unknownHandlerFacts(): HandlerFacts {
  return {
    readState: 'unknown',
    chasersOn: [],
    overdueMilestones: null,
    liveAgents: new Map<string, number>(),
    coverageByGap: new Map<GapId, number>(),
    claims: [],
  };
}

/** What the caller knows about the one entity it is asking about. */
export interface HandlerEntity {
  /**
   * The gap's own per-entity answer (`GapItem.handledBy`), where the gap
   * computed one. `undefined` means "not asked"; `null` means the gap found
   * nobody still working it. When given, it decides WHICH automatic sender
   * the entity is with; the resolver then checks that sender can act.
   */
  claim?: 'chaser' | 'agent' | null;
  /**
   * WHICH chaser or agent made the claim, where the caller knows (the gate
   * does: it is the sender). A job can have two senders of one kind: the
   * intake job has `chase_intake` and `intake_reminder`, the client-reply job
   * the Gmail and the Outlook receptionist. Without this the resolver would
   * name the first one that can act, and refuse the other one's own row
   * (Learning Loop Phase A 5b). Ignored unless it is a sender of this job.
   */
  claimant?: SenderId;
  /** Days into the job's clock (days past due for an invoice). */
  ageDays?: number;
  /** When the job's clock started (an invoice's due date), so `until` can be
      a date. */
  since?: string;
  /**
   * The entity itself (an invoice id, a proposal id, a namespaced key), so a
   * live hold on it can be found (slice 7). Absent: no hold is looked for.
   */
  entityId?: string;
}

export type Handler = 'chaser' | 'agent' | 'owner' | 'nobody';

/**
 * The answer.
 *
 * `nobody` is part of the shape the gate will share; no client job returns it
 * today, because the owner can always act on every one of them.
 */
export interface WhoHandles {
  jobId: JobId;
  handler: Handler;
  /** Which sender, when the handler is a chaser or an agent. */
  sender?: SenderId;
  /** The last day the sender reaches, as a date, when that is known. */
  until?: string;
  readState: 'ok' | 'unknown';
  /** Every automatic sender that can act on this job at all, whoever is first. */
  automatic: { chaser?: OperationalAutomationId; agent?: string };
}

/**
 * Can this agent act at all, as opposed to merely being installed?
 *
 *   live            active, scheduled, not dead-lettered (`coverageByBoth`)
 *   not gated       the job's `pairedAgentRelation: 'gates'` chaser is on
 *                   (SA carry S2-D9: `sendInvoiceChase` refuses otherwise)
 *   not starved     an agent whose find starts after its chaser's stamp has
 *                   that chaser on (SA carry S2-D10)
 */
export function agentCanAct(agent: AutomationAgent, facts: HandlerFacts): boolean {
  if (!facts.liveAgents.has(agent.id)) return false;
  if (agent.jobId && gatingChaserOff(agent.jobId, facts.chasersOn)) return false;
  if (
    agent.startsAfterAlongside &&
    agent.worksAlongside &&
    !facts.chasersOn.includes(agent.worksAlongside as OperationalAutomationId)
  ) {
    return false;
  }
  return true;
}

function untilDate(since: string | undefined, throughDay: number | null | undefined): string | undefined {
  if (!since || throughDay === null || throughDay === undefined) return undefined;
  const start = Date.parse(since);
  if (!Number.isFinite(start)) return undefined;
  return new Date(start + throughDay * DAY_MS).toISOString();
}

export function whoHandles(jobId: JobId, entity: HandlerEntity, facts: HandlerFacts): WhoHandles {
  /* Display fails open: the owner is told (J-R5). */
  if (facts.readState !== 'ok') {
    return { jobId, handler: 'owner', readState: 'unknown', automatic: {} };
  }

  const { chasers, agents } = sendersForJob(jobId);
  const chaser = chasers.find(entry => facts.chasersOn.includes(entry.id));
  const agent = agents.find(entry => agentCanAct(entry, facts));
  const automatic = { chaser: chaser?.id, agent: agent?.id };
  const agentThroughDay = agent ? facts.liveAgents.get(agent.id) ?? null : null;

  const asChaser = (): WhoHandles => ({
    jobId,
    handler: 'chaser',
    sender: `chaser:${chaser!.id}`,
    readState: 'ok',
    automatic,
  });
  const asAgent = (): WhoHandles => ({
    jobId,
    handler: 'agent',
    sender: `agent:${agent!.id}`,
    until: untilDate(entity.since, agentThroughDay),
    readState: 'ok',
    automatic,
  });
  const asOwner = (): WhoHandles => ({ jobId, handler: 'owner', readState: 'ok', automatic });

  /*
   * A SEND HELD FOR THE OWNER'S OK MAKES THE ENTITY HERS (A2-R4, slice 7).
   * While she decides, no chaser or agent sends for it, and every surface says
   * it waits on her. First, before any claim or timeline: a hold outranks
   * whoever was working the entity when the check tripped.
   */
  if (
    entity.entityId &&
    facts.claims.some(claim => claim.kind === 'hold' && claim.jobId === jobId && claim.entityId === entity.entityId)
  ) {
    return asOwner();
  }

  /*
   * THE GAP ALREADY DECIDED WHICH SENDER HAS THIS ROW. The resolver decides
   * whether that sender can act. A chaser claim with the chaser off, or an
   * agent claim with the agent gated, stopped or starved, is the owner's.
   */
  if (entity.claim !== undefined) {
    /* The named claimant first, when it is this job's and can act. */
    const [claimantKind, claimantId] = (entity.claimant ?? '').split(':', 2);
    if (entity.claim === 'chaser' && claimantKind === 'chaser') {
      const named = chasers.find(entry => entry.id === claimantId && facts.chasersOn.includes(entry.id));
      if (named) return { ...asOwner(), handler: 'chaser', sender: `chaser:${named.id}` };
    }
    if (entity.claim === 'agent' && claimantKind === 'agent') {
      const named = agents.find(entry => entry.id === claimantId && agentCanAct(entry, facts));
      if (named) {
        return {
          ...asOwner(),
          handler: 'agent',
          sender: `agent:${named.id}`,
          until: untilDate(entity.since, facts.liveAgents.get(named.id) ?? null),
        };
      }
    }
    if (entity.claim === 'chaser' && chaser) return asChaser();
    if (entity.claim === 'agent' && agent) return asAgent();
    return asOwner();
  }

  /* The invoice job has a derived timeline (`senderOrder`). */
  if (jobId === 'invoice_chase' && entity.ageDays !== undefined) {
    const window = windowForDay(
      invoiceChaseOrder({
        milestones: facts.overdueMilestones,
        chaserOn: Boolean(chaser),
        agentThroughDay,
      }),
      entity.ageDays
    );
    if (!window) return asOwner();
    if (window.sender.startsWith('chaser:') && chaser) return asChaser();
    if (window.sender.startsWith('agent:') && agent) {
      return { ...asAgent(), until: untilDate(entity.since, window.throughDay) };
    }
    return asOwner();
  }

  if (chaser) return asChaser();

  if (agent) {
    /* Past the owner's stop rule the agent has let go of it (`coverage.ts`). */
    if (
      entity.ageDays !== undefined &&
      Number.isFinite(entity.ageDays) &&
      agentThroughDay !== null &&
      entity.ageDays > agentThroughDay
    ) {
      return asOwner();
    }
    return asAgent();
  }

  return asOwner();
}

/** Every job's answer, as plain JSON, for a surface with no single entity. */
export type JobHandlers = Partial<Record<JobId, WhoHandles>>;

export function jobHandlers(facts: HandlerFacts): JobHandlers {
  const out: JobHandlers = {};
  for (const jobId of JOB_IDS) out[jobId] = whoHandles(jobId, {}, facts);
  return out;
}

/**
 * The live agent working this GAP, or null. What `findGaps` withholds by.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE AGENT HALF, KEYED BY THE GAP THE AGENT DECLARES (`coversGap`).
 *
 * Not "any agent with the gap's job": `quote_deadline_unanswered` belongs to
 * the quote job through the chaser's `alsoGapIds`, but the stalled-deals agent
 * declares only `quote_awaiting_client`. Withholding by job would hide a gap
 * from the owner's list and briefing that no agent claims, which this slice
 * must not do. Keyed by `coversGap`, the set is exactly the one the old
 * `coverage.has(gapId)` test used, now with the same can-act rules as every
 * other answer here. Unknown facts withhold nothing.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function agentHandlingGap(gapId: string, facts: HandlerFacts): string | null {
  if (facts.readState !== 'ok') return null;
  const agent = AUTOMATION_AGENTS.find(
    entry => entry.coversGap === gapId && agentCanAct(entry, facts)
  );
  return agent?.id ?? null;
}

/**
 * The translation key that names a sender to the owner, or null for `owner`
 * or an unknown id. The chaser's card label, or the agent's name, so the
 * advisor card and the team card call it the same thing.
 */
export function senderLabelKey(sender: SenderId | undefined): string | null {
  if (!sender || sender === 'owner') return null;
  const [kind, id] = sender.split(':', 2);
  if (kind === 'chaser') return chaserById(id)?.labelKey ?? null;
  if (kind === 'agent') return agentById(id)?.nameKey ?? null;
  return null;
}

/**
 * The live agents that can actually act, with their stop rule in days: the
 * coverage map the advisor ranking and its "handled by" label read.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SA ruling on the detect cron's own coverage read (slice 4 carry C4-2,
 * Learning Loop Phase A 5a). The cron read `coverageByBoth` itself, beside the
 * snapshot's load, and counted every live agent. A gated agent (S2-D9) or a
 * starved one (S2-D10) sends nothing, so it must neither damp a card nor be
 * named on it as handling the work. Same shape as `liveAgents`
 * (`automation id -> stop day`), so the ranking join in `coveredDetectors.ts`
 * is unchanged (S4-D6): only agents that cannot act drop out.
 *
 * Unknown facts give an empty map: no damp, nobody named. The display fails
 * open to the owner.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function actingAgentCoverage(facts: HandlerFacts): ReadonlyMap<string, number> {
  const acting = new Map<string, number>();
  if (facts.readState !== 'ok') return acting;
  for (const [id, stopDay] of facts.liveAgents) {
    const agent = agentById(id);
    if (agent && agentCanAct(agent, facts)) acting.set(id, stopDay);
  }
  return acting;
}
