/**
 * Who is sending, for a send verb run through BizQL (Learning Loop Phase A 5a).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SAME LINE `MutateExecutor` ALREADY DRAWS.
 *
 * `proposals.remind` has long passed `automated: ctx.consumer === 'kernel'`:
 * an agent run is automatic, anything else (the chat after the owner confirmed
 * it in `ConfirmationStore`, a saved plan the owner pressed) is the owner. The
 * gate needs the same answer as a `sender`, and for an agent it needs WHICH
 * agent, because only the job's own agent may send in its window.
 *
 *   not kernel                 'owner'
 *   kernel, catalogue agent    'agent:<catalogue id>' (`agent_config.business_os_automation.id`)
 *   kernel, any other agent    'agent:<agent row id>' (a user-built agent owns no job)
 *   kernel, no agent id        'agent:unidentified' (refused wherever a job has an owner)
 *
 * The agent row is read user-scoped (`AgentRepository.findById(id, userId)`),
 * so an id that is not this business's resolves to its own id and owns nothing.
 *
 * SERVER ONLY: reads through a repository.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/jobs/senderForRun
 */

import { agentRepository } from '@/lib/repositories/AgentRepository';
import type { GateSender } from './jobs';

export interface RunIdentity {
  userId: string;
  consumer?: 'chat' | 'detector' | 'kernel' | 'test';
  agentId?: string;
}

export async function senderForRun(run: RunIdentity): Promise<GateSender> {
  if (run.consumer !== 'kernel') return 'owner';
  if (!run.agentId) return 'agent:unidentified';

  const { data: agent } = await agentRepository.findById(run.agentId, run.userId);
  const config = (agent?.agent_config ?? null) as { business_os_automation?: { id?: unknown } } | null;
  const automationId = config?.business_os_automation?.id;
  return typeof automationId === 'string' && automationId.length > 0
    ? `agent:${automationId}`
    : `agent:${run.agentId}`;
}
