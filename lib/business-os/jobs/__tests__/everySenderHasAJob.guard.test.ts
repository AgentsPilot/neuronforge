/**
 * Every sender that can reach a client is mapped to a job (J-R9).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE MATRIX IS KEPT TRUE BY A TEST, NOT BY MEMORY.
 *
 * "One owner per job" only holds if no sender exists outside the jobs. This
 * enumerates every kind of sender from the registries themselves, never from a
 * list kept here:
 *
 *   chasers     every `OPERATIONAL_AUTOMATIONS` entry
 *   agents      every `AUTOMATION_AGENTS` entry whose PLAN contains a send verb
 *               (read from its steps JSON against the catalogue's
 *               `risk: 'send'` actions, so a plan edit that adds a send is
 *               seen without anyone updating this file)
 *   advisor     every `TRIGGERABLE_PROCESSES` entry, its per-detector jobs
 *               (equal to `DETECTOR_TO_PROCESS`, both ways, W-Q3), and every
 *               `InsightActionKind` through the enqueuer's process map
 *   Needs-you   every action `endpointFor` posts, every action in
 *               `LEAVES_THE_BUILDING`, and the three that send outside it
 *   catalogue   every action with `risk: 'send'`, equal to
 *               `CATALOG_SEND_VERB_JOBS`, both ways
 *
 * The only lists here are the EXCEPTIONS, each with its reason. The last block
 * adds a fake sender of each kind and proves the guard fails on it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { OPERATIONAL_AUTOMATIONS } from '@/lib/business-os/gaps/automations';
import { AUTOMATION_AGENTS } from '@/lib/business-os/automations/catalog';
import {
  DETECTOR_TO_PROCESS,
  TRIGGERABLE_PROCESSES,
} from '@/lib/business-os/insight/kernel/TriggerableProcesses';
import { NEEDS_YOU_ACTIONS } from '@/lib/business-os/gaps/actions';
import { SEMANTIC_CATALOG } from '@/lib/business-os/catalog/catalog';
import { CATALOG_SEND_VERB_JOBS, isJobId } from '../jobs';

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');
const strip = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// ── the exceptions, each with its reason ─────────────────────────────────────

/** Chasers that write to no client, so carry `jobId: null`. */
const CHASERS_THAT_SEND_NOTHING: Record<string, string> = {
  auto_complete_meetings: "marks the owner's own past meetings complete; writes to nobody",
};

/** Processes that send nothing to a client, so carry `jobId: 'none'`. */
const PROCESSES_THAT_SEND_NOTHING: Record<string, string> = {
  draft_reply_templates: 'suggestions for the owner; the enqueuer refuses it',
};

/** Needs-you actions that send outside `endpointFor`, each through its own control. */
/*
 * Card posts in `endpointFor` that reach NO client, so they have no job
 * (`jobId: 'none'` in NEEDS_YOU_ACTIONS). Each says why. Added on purpose by
 * money fix A-F3 (SA code review finding 1).
 */
const NEEDS_YOU_POSTS_THAT_SEND_NOTHING: Record<string, string> = {
  keep_billing:
    "lifts the biller's hold on a plan Stripe ended; it writes one plan row and sends nothing (any invoice is raised later by the biller, under its own job)",
};

const NEEDS_YOU_SENDS_OUTSIDE_ENDPOINT: Record<string, string> = {
  refund: 'RefundModal posts to /api/payments/refunds, which tells the client',
  extend_quote: 'the extend dialog may email the client through sendQuoteReminder',
  answer_client: 'the reply box posts to /api/business-os/gaps/reply',
};

// ── the inventory, read from the registries ─────────────────────────────────

interface SenderInventory {
  chasers: Array<{ id: string; jobId: string | null }>;
  agents: Array<{ id: string; jobId: string | null; sendActions: string[] }>;
  processes: Array<{ id: string; jobId: string; jobByDetector?: Readonly<Record<string, string>> }>;
  detectorToProcess: Readonly<Record<string, string>>;
  insightActionKinds: string[];
  kindToProcess: Record<string, string>;
  needsYouJobs: Readonly<Record<string, { jobId: string }>>;
  needsYouSends: string[];
  catalogSendVerbs: string[];
  verbJobs: Readonly<Record<string, string>>;
}

/** `<verb>_<entity>`, the plugin action name, for every catalogue send verb. */
function catalogSendVerbs(): Array<{ verbKey: string; pluginAction: string }> {
  const out: Array<{ verbKey: string; pluginAction: string }> = [];
  for (const [entity, def] of Object.entries(SEMANTIC_CATALOG)) {
    const actions = (def as { actions?: Record<string, { risk?: string }> }).actions ?? {};
    for (const [verb, action] of Object.entries(actions)) {
      if (action.risk === 'send') out.push({ verbKey: `${entity}.${verb}`, pluginAction: `${verb}_${entity}` });
    }
  }
  return out;
}

/** Every business-os action a plan calls, at any depth (scatter, conditional). */
function planActions(steps: unknown): string[] {
  const found: string[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node && typeof node === 'object') {
      const record = node as Record<string, unknown>;
      if (record.plugin === 'business-os' && typeof record.action === 'string') found.push(record.action);
      Object.values(record).forEach(walk);
    }
  };
  walk(steps);
  return found;
}

function realInventory(): SenderInventory {
  const sendVerbs = catalogSendVerbs();
  const sendActions = new Set(sendVerbs.map(v => v.pluginAction));

  const repo = strip(read('lib/repositories/InsightActionRepository.ts'));
  const kindUnion = repo.match(/export type InsightActionKind\s*=([^;]+);/)?.[1] ?? '';
  const insightActionKinds = [...kindUnion.matchAll(/'([a-z_]+)'/g)].map(m => m[1]);

  const enqueuer = strip(read('lib/business-os/insight/automation/InsightActionEnqueuer.ts'));
  const effects = enqueuer.match(/const PROCESS_EFFECTS[^=]*=\s*\{([\s\S]*?)\n\};/)?.[1] ?? '';
  const kindToProcess: Record<string, string> = {};
  for (const m of effects.matchAll(/(\w+):\s*\{\s*kind:\s*'(\w+)'/g)) kindToProcess[m[2]] = m[1];

  const card = strip(read('components/business-os/insight/NeedsYouCard.tsx'));
  const endpointBody = card.slice(card.indexOf('const endpointFor = ('));
  const endpointCases = [
    ...endpointBody.slice(0, endpointBody.indexOf('\n  };')).matchAll(/case '(\w+)':/g),
  ].map(m => m[1]);
  const leaves = card.match(/const LEAVES_THE_BUILDING = new Set<string>\(\[([\s\S]*?)\]\)/)?.[1] ?? '';
  const leavesActions = [...leaves.matchAll(/'(\w+)'/g)].map(m => m[1]);

  return {
    chasers: OPERATIONAL_AUTOMATIONS.map(a => ({ id: a.id, jobId: a.jobId })),
    agents: AUTOMATION_AGENTS.map(a => ({
      id: a.id,
      jobId: a.jobId,
      sendActions: planActions(a.steps).filter(action => sendActions.has(action)),
    })),
    processes: Object.values(TRIGGERABLE_PROCESSES).map(p => ({
      id: p.processId,
      jobId: p.jobId,
      jobByDetector: p.jobByDetector,
    })),
    detectorToProcess: DETECTOR_TO_PROCESS,
    insightActionKinds,
    kindToProcess,
    needsYouJobs: NEEDS_YOU_ACTIONS,
    needsYouSends: [
      ...new Set([...endpointCases, ...leavesActions, ...Object.keys(NEEDS_YOU_SENDS_OUTSIDE_ENDPOINT)]),
    ].filter(action => !(action in NEEDS_YOU_POSTS_THAT_SEND_NOTHING)),
    catalogSendVerbs: sendVerbs.map(v => v.verbKey),
    verbJobs: CATALOG_SEND_VERB_JOBS,
  };
}

/** Every sender with no job, as a readable line. Empty means the matrix holds. */
function unmappedSenders(inv: SenderInventory): string[] {
  const problems: string[] = [];

  for (const chaser of inv.chasers) {
    const exempt = chaser.id in CHASERS_THAT_SEND_NOTHING;
    if (chaser.jobId === null && !exempt) problems.push(`chaser ${chaser.id} has no job`);
    if (chaser.jobId !== null && !isJobId(chaser.jobId)) problems.push(`chaser ${chaser.id}: unknown job ${chaser.jobId}`);
    if (chaser.jobId !== null && exempt) problems.push(`chaser ${chaser.id} is listed as sending nothing but has a job`);
  }

  for (const agent of inv.agents) {
    const sends = agent.sendActions.length > 0;
    if (sends && agent.jobId === null) {
      problems.push(`agent ${agent.id} sends (${agent.sendActions.join(', ')}) but has no job`);
    }
    if (agent.jobId !== null && !isJobId(agent.jobId)) problems.push(`agent ${agent.id}: unknown job ${agent.jobId}`);
    if (!sends && agent.jobId !== null) problems.push(`agent ${agent.id} has a job but its plan sends nothing`);
  }

  for (const process of inv.processes) {
    if (process.jobId === 'none') {
      if (!(process.id in PROCESSES_THAT_SEND_NOTHING)) problems.push(`process ${process.id} has no job`);
      continue;
    }
    if (process.jobId === 'by_detector') {
      const routed = Object.entries(inv.detectorToProcess)
        .filter(([, processId]) => processId === process.id)
        .map(([detectorId]) => detectorId)
        .sort();
      const mapped = Object.keys(process.jobByDetector ?? {}).sort();
      for (const detectorId of routed) {
        if (!mapped.includes(detectorId)) problems.push(`detector ${detectorId} reaches ${process.id} with no job`);
      }
      for (const detectorId of mapped) {
        if (!routed.includes(detectorId)) problems.push(`${process.id} names a job for ${detectorId}, which is not routed to it`);
      }
      for (const [detectorId, jobId] of Object.entries(process.jobByDetector ?? {})) {
        if (!isJobId(jobId)) problems.push(`${process.id}/${detectorId}: unknown job ${jobId}`);
      }
      continue;
    }
    if (!isJobId(process.jobId)) problems.push(`process ${process.id}: unknown job ${process.jobId}`);
  }

  for (const kind of inv.insightActionKinds) {
    const processId = inv.kindToProcess[kind];
    const process = inv.processes.find(p => p.id === processId);
    if (!process) problems.push(`insight action kind ${kind} is produced by no known process`);
    else if (process.jobId === 'none') problems.push(`insight action kind ${kind} sends through a process with no job`);
  }

  for (const action of inv.needsYouSends) {
    const spec = inv.needsYouJobs[action];
    if (!spec) problems.push(`Needs-you action ${action} is not in NEEDS_YOU_ACTIONS`);
    else if (spec.jobId === 'none') problems.push(`Needs-you action ${action} sends but is mapped to no job`);
    else if (!isJobId(spec.jobId)) problems.push(`Needs-you action ${action}: unknown job ${spec.jobId}`);
  }

  const mappedVerbs = Object.keys(inv.verbJobs).sort();
  for (const verb of inv.catalogSendVerbs) {
    if (!(verb in inv.verbJobs)) problems.push(`catalogue send verb ${verb} has no job`);
  }
  for (const verb of mappedVerbs) {
    if (!inv.catalogSendVerbs.includes(verb)) problems.push(`CATALOG_SEND_VERB_JOBS names ${verb}, which is not a send verb`);
    const job = inv.verbJobs[verb];
    if (job !== 'from_agent' && !isJobId(job)) problems.push(`catalogue verb ${verb}: unknown job ${job}`);
  }

  return problems;
}

// ── the guard ────────────────────────────────────────────────────────────────

describe('every sender that can reach a client is mapped to a job (J-R9)', () => {
  const inventory = realInventory();

  /* The exemption cannot hide a sender: each exempt post is mapped to no job, and none leaves the building. */
  it('a card post exempted as sending nothing is really jobless and never asks before leaving', () => {
    const card = read('components/business-os/insight/NeedsYouCard.tsx');
    const leaves = card.match(/const LEAVES_THE_BUILDING = new Set<string>\(\[([\s\S]*?)\]\)/)?.[1] ?? '';
    for (const action of Object.keys(NEEDS_YOU_POSTS_THAT_SEND_NOTHING)) {
      expect({ action, jobId: inventory.needsYouJobs[action as keyof typeof inventory.needsYouJobs]?.jobId }).toEqual({
        action,
        jobId: 'none',
      });
      expect(leaves).not.toContain(`'${action}'`);
    }
  });

  it('reads a non-trivial inventory, so a broken parser cannot pass by finding nothing', () => {
    expect(inventory.chasers.length).toBeGreaterThanOrEqual(8);
    expect(inventory.agents.filter(a => a.sendActions.length > 0).length).toBeGreaterThanOrEqual(7);
    expect(inventory.processes.length).toBeGreaterThanOrEqual(4);
    expect(inventory.insightActionKinds).toEqual(
      expect.arrayContaining(['chase_invoice', 'followup_nudge', 'booking_reminder'])
    );
    expect(Object.keys(inventory.kindToProcess).length).toBe(inventory.insightActionKinds.length);
    expect(inventory.needsYouSends).toEqual(
      expect.arrayContaining(['send_booking_link', 'chase_payment', 'chase_quote', 'cancel_booking'])
    );
    expect(inventory.catalogSendVerbs.length).toBeGreaterThanOrEqual(11);
  });

  it('finds no unmapped sender', () => {
    expect(unmappedSenders(inventory)).toEqual([]);
  });

  it('each verb an agent sends with "from_agent" is done by an agent that has a job', () => {
    const sendVerbs = catalogSendVerbs();
    for (const { verbKey, pluginAction } of sendVerbs) {
      if (CATALOG_SEND_VERB_JOBS[verbKey] !== 'from_agent') continue;
      for (const agent of inventory.agents.filter(a => a.sendActions.includes(pluginAction))) {
        expect(`${agent.id}:${agent.jobId !== null}`).toBe(`${agent.id}:true`);
      }
    }
  });

  it('every Needs-you action is in the one map (SR-13), typed so a new action must be added', () => {
    /* `Record<NonNullable<GapAction>, …>` is the compile-time half. This is the
       run-time half: the map names no action the card does not know. */
    const typesSrc = strip(read('lib/business-os/gaps/types.ts'));
    const start = typesSrc.indexOf('export type GapAction =');
    const union = typesSrc.slice(start, typesSrc.indexOf('| null;', start));
    const actions = [...union.matchAll(/\|\s*'(\w+)'/g)].map(m => m[1]).sort();
    expect(Object.keys(NEEDS_YOU_ACTIONS).sort()).toEqual(actions);
  });
});

describe('the guard fails on a sender with no job (fixture)', () => {
  const base = () => realInventory();

  it('a new chaser with no job', () => {
    const inv = base();
    inv.chasers = [...inv.chasers, { id: 'chase_everything', jobId: null }];
    expect(unmappedSenders(inv)).toContain('chaser chase_everything has no job');
  });

  it('an agent whose plan sends and that names no job', () => {
    const inv = base();
    inv.agents = [...inv.agents, { id: 'nudge_everyone', jobId: null, sendActions: ['invite_contacts'] }];
    expect(unmappedSenders(inv)).toContain('agent nudge_everyone sends (invite_contacts) but has no job');
  });

  it('a detector routed to the nudge with no per-detector job', () => {
    const inv = base();
    inv.detectorToProcess = { ...inv.detectorToProcess, fake_new_detector: 'send_followup_nudge' };
    expect(unmappedSenders(inv)).toContain('detector fake_new_detector reaches send_followup_nudge with no job');
  });

  it('a new insight action kind with no process', () => {
    const inv = base();
    inv.insightActionKinds = [...inv.insightActionKinds, 'sms_blast'];
    expect(unmappedSenders(inv)).toContain('insight action kind sms_blast is produced by no known process');
  });

  it('a Needs-you action that sends and is mapped to no job', () => {
    const inv = base();
    inv.needsYouSends = [...inv.needsYouSends, 'write_quote'];
    expect(unmappedSenders(inv)).toContain('Needs-you action write_quote sends but is mapped to no job');
  });

  it('a catalogue send verb with no job', () => {
    const inv = base();
    inv.catalogSendVerbs = [...inv.catalogSendVerbs, 'contacts.blast'];
    expect(unmappedSenders(inv)).toContain('catalogue send verb contacts.blast has no job');
  });
});
