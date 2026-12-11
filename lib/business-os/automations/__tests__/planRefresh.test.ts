/**
 * The installed-plan refresh behind `scripts/refresh-installed-agent-plans.ts`
 * (Learning Loop Phase A, slice 3; workplan §2.5; SA SR-10).
 *
 * Pinned, against the REAL catalogue and an in-memory repository:
 *
 *   · a dry run writes nothing, and still reports what is behind;
 *   · each row gets the plan its OWN config names, never the one asked for on
 *     the command line (an Outlook install never receives the Gmail plan);
 *   · a second `apply` changes nothing (idempotent);
 *   · the chat eval account is left out unless named;
 *   · a row whose tag and config disagree is skipped, not guessed at;
 *   · a failed steps write leaves the fingerprint alone.
 */

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

import { AUTOMATION_AGENTS } from '../catalog';
import {
  CHAT_EVAL_ACCOUNT_ID,
  planRefreshFor,
  refreshInstalledPlans,
  type InstalledAgentRow,
  type PlanRefreshRepository,
} from '../planRefresh';
import { AUTOMATION_AGENT_TAG, automationAgentTag, planVersion, type AutomationAgentId } from '../types';

const GMAIL = AUTOMATION_AGENTS.find(a => a.id === 'draft_client_replies')!;
const OUTLOOK = AUTOMATION_AGENTS.find(a => a.id === 'draft_client_replies_outlook')!;
const BOTH = ['draft_client_replies', 'draft_client_replies_outlook'];

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

function install(
  id: string,
  userId: string,
  automationId: AutomationAgentId,
  version: string | null = 'old-version'
): InstalledAgentRow {
  return {
    id,
    user_id: userId,
    tags: [AUTOMATION_AGENT_TAG, automationAgentTag(automationId)],
    agent_config: {
      business_os_automation: {
        id: automationId,
        cadence: 'daily',
        ...(version ? { planVersion: version } : {}),
      },
      untouched: 'kept',
    },
  };
}

/** An in-memory repository that really applies its writes, so a rerun sees them. */
function memoryRepo(rows: InstalledAgentRow[], fail: { steps?: boolean } = {}) {
  const store = new Map(rows.map(r => [r.id, JSON.parse(JSON.stringify(r)) as InstalledAgentRow]));
  const stepsWritten = new Map<string, unknown>();

  const repo: PlanRefreshRepository & {
    findLiveByTagForOperator: jest.Mock;
    updatePilotSteps: jest.Mock;
    update: jest.Mock;
  } = {
    findLiveByTagForOperator: jest.fn(async (tag: string, options?: { userId?: string }) => ({
      data: [...store.values()].filter(
        r => (r.tags ?? []).includes(tag) && (!options?.userId || r.user_id === options.userId)
      ),
      error: null,
    })),
    updatePilotSteps: jest.fn(async (id: string, userId: string, steps: unknown) => {
      if (fail.steps) return { data: null, error: new Error('write refused') };
      const row = store.get(id);
      if (!row || row.user_id !== userId) return { data: null, error: new Error('not found') };
      stepsWritten.set(id, steps);
      return { data: {}, error: null };
    }),
    update: jest.fn(async (id: string, userId: string, input: { agent_config: Record<string, unknown> }) => {
      const row = store.get(id);
      if (!row || row.user_id !== userId) return { data: null, error: new Error('not found') };
      row.agent_config = input.agent_config;
      return { data: {}, error: null };
    }),
  };

  return { repo, store, stepsWritten };
}

describe('dry run', () => {
  it('writes nothing, and reports what is behind', async () => {
    const { repo } = memoryRepo([install('agent-1', USER_A, 'draft_client_replies')]);

    const report = await refreshInstalledPlans({
      repo,
      catalogue: AUTOMATION_AGENTS,
      automationIds: BOTH,
      apply: false,
    });

    expect(report.stale).toEqual([
      { agentId: 'agent-1', automationId: 'draft_client_replies', from: 'old-version', to: planVersion(GMAIL.steps) },
    ]);
    expect(report.updated).toEqual([]);
    expect(repo.updatePilotSteps).not.toHaveBeenCalled();
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('reads through the shared automation tag, narrowed to one account when asked', async () => {
    const { repo } = memoryRepo([]);
    await refreshInstalledPlans({ repo, catalogue: AUTOMATION_AGENTS, automationIds: BOTH, userId: USER_A, apply: false });
    expect(repo.findLiveByTagForOperator).toHaveBeenCalledWith(AUTOMATION_AGENT_TAG, { userId: USER_A });
  });
});

describe('each row gets its own plan', () => {
  it('writes the Outlook plan to the Outlook install and the Gmail plan to the Gmail install', async () => {
    const { repo, stepsWritten, store } = memoryRepo([
      install('gmail-agent', USER_A, 'draft_client_replies'),
      install('outlook-agent', USER_B, 'draft_client_replies_outlook'),
    ]);

    const report = await refreshInstalledPlans({ repo, catalogue: AUTOMATION_AGENTS, automationIds: BOTH, apply: true });

    expect(report.updated.sort()).toEqual(['gmail-agent', 'outlook-agent']);
    expect(stepsWritten.get('gmail-agent')).toBe(GMAIL.steps);
    expect(stepsWritten.get('outlook-agent')).toBe(OUTLOOK.steps);

    /* Written user-scoped, with each row's own owner. */
    expect(repo.updatePilotSteps).toHaveBeenCalledWith('gmail-agent', USER_A, GMAIL.steps);
    expect(repo.updatePilotSteps).toHaveBeenCalledWith('outlook-agent', USER_B, OUTLOOK.steps);

    /* The fingerprint moves; everything else the owner chose stays. */
    const config = store.get('outlook-agent')!.agent_config as Record<string, Record<string, unknown> | string>;
    expect((config.business_os_automation as Record<string, unknown>).planVersion).toBe(planVersion(OUTLOOK.steps));
    expect((config.business_os_automation as Record<string, unknown>).cadence).toBe('daily');
    expect((config.business_os_automation as Record<string, unknown>).id).toBe('draft_client_replies_outlook');
    expect(config.untouched).toBe('kept');
  });

  it('asking for the Gmail plan never touches an Outlook install', async () => {
    const { repo } = memoryRepo([install('outlook-agent', USER_B, 'draft_client_replies_outlook')]);

    const report = await refreshInstalledPlans({
      repo,
      catalogue: AUTOMATION_AGENTS,
      automationIds: ['draft_client_replies'],
      apply: true,
    });

    expect(report.scanned).toBe(0);
    expect(repo.updatePilotSteps).not.toHaveBeenCalled();
  });

  it('a row whose tag and config disagree is skipped, not guessed at', async () => {
    const row = install('mid-repoint', USER_A, 'draft_client_replies_outlook');
    row.tags = [AUTOMATION_AGENT_TAG, automationAgentTag('draft_client_replies')];

    expect(planRefreshFor(row, AUTOMATION_AGENTS, new Set(BOTH))).toEqual({
      kind: 'inconsistent',
      automationId: 'draft_client_replies_outlook',
    });

    const { repo } = memoryRepo([row]);
    const report = await refreshInstalledPlans({ repo, catalogue: AUTOMATION_AGENTS, automationIds: BOTH, apply: true });
    expect(report.skipped).toEqual([{ agentId: 'mid-repoint', reason: 'inconsistent' }]);
    expect(repo.updatePilotSteps).not.toHaveBeenCalled();
  });

  it('a row whose config names no automation is skipped', async () => {
    const row = install('no-config', USER_A, 'draft_client_replies');
    row.agent_config = {};
    const { repo } = memoryRepo([row]);

    const report = await refreshInstalledPlans({ repo, catalogue: AUTOMATION_AGENTS, automationIds: BOTH, apply: true });
    expect(report.skipped).toEqual([{ agentId: 'no-config', reason: 'unknown_automation' }]);
    expect(repo.updatePilotSteps).not.toHaveBeenCalled();
  });
});

describe('idempotent', () => {
  it('a second apply changes nothing', async () => {
    const { repo } = memoryRepo([
      install('gmail-agent', USER_A, 'draft_client_replies'),
      install('outlook-agent', USER_B, 'draft_client_replies_outlook', null),
    ]);

    const first = await refreshInstalledPlans({ repo, catalogue: AUTOMATION_AGENTS, automationIds: BOTH, apply: true });
    expect(first.updated).toHaveLength(2);

    repo.updatePilotSteps.mockClear();
    repo.update.mockClear();

    const second = await refreshInstalledPlans({ repo, catalogue: AUTOMATION_AGENTS, automationIds: BOTH, apply: true });
    expect(second.updated).toEqual([]);
    expect(second.stale).toEqual([]);
    expect(second.current).toHaveLength(2);
    expect(repo.updatePilotSteps).not.toHaveBeenCalled();
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('a current install is never written', async () => {
    const { repo } = memoryRepo([install('fresh', USER_A, 'draft_client_replies', planVersion(GMAIL.steps))]);
    const report = await refreshInstalledPlans({ repo, catalogue: AUTOMATION_AGENTS, automationIds: BOTH, apply: true });
    expect(report.current).toEqual([{ agentId: 'fresh', automationId: 'draft_client_replies' }]);
    expect(repo.updatePilotSteps).not.toHaveBeenCalled();
  });
});

describe('the chat eval account', () => {
  it('is left out of an all-account run, and counted as left out', async () => {
    const { repo } = memoryRepo([
      install('eval-agent', CHAT_EVAL_ACCOUNT_ID, 'draft_client_replies'),
      install('other-agent', USER_A, 'draft_client_replies'),
    ]);

    const report = await refreshInstalledPlans({ repo, catalogue: AUTOMATION_AGENTS, automationIds: BOTH, apply: true });

    expect(report.excludedEvalAccount).toBe(1);
    expect(report.updated).toEqual(['other-agent']);
    expect(repo.updatePilotSteps).not.toHaveBeenCalledWith('eval-agent', expect.anything(), expect.anything());
  });

  it('is included only when it is the account named', async () => {
    const { repo } = memoryRepo([install('eval-agent', CHAT_EVAL_ACCOUNT_ID, 'draft_client_replies')]);

    const report = await refreshInstalledPlans({
      repo,
      catalogue: AUTOMATION_AGENTS,
      automationIds: BOTH,
      userId: CHAT_EVAL_ACCOUNT_ID,
      apply: true,
    });

    expect(report.excludedEvalAccount).toBe(0);
    expect(report.updated).toEqual(['eval-agent']);
  });
});

describe('failures', () => {
  it('a failed steps write leaves the fingerprint alone and is reported', async () => {
    const { repo, store } = memoryRepo([install('agent-1', USER_A, 'draft_client_replies')], { steps: true });

    const report = await refreshInstalledPlans({ repo, catalogue: AUTOMATION_AGENTS, automationIds: BOTH, apply: true });

    expect(report.failed).toEqual([{ agentId: 'agent-1', failedAt: 'pilot_steps' }]);
    expect(repo.update).not.toHaveBeenCalled();
    const config = store.get('agent-1')!.agent_config as Record<string, Record<string, unknown>>;
    expect(config.business_os_automation.planVersion).toBe('old-version');
  });

  it('an unreadable agent list stops the run before anything is written', async () => {
    const { repo } = memoryRepo([]);
    repo.findLiveByTagForOperator.mockResolvedValueOnce({ data: null, error: new Error('db down') });

    await expect(
      refreshInstalledPlans({ repo, catalogue: AUTOMATION_AGENTS, automationIds: BOTH, apply: true })
    ).rejects.toThrow('Could not list installed automation agents');
    expect(repo.updatePilotSteps).not.toHaveBeenCalled();
  });
});

describe('the script', () => {
  const { readFileSync } = jest.requireActual('fs') as typeof import('fs');
  const { join } = jest.requireActual('path') as typeof import('path');
  const source = readFileSync(join(process.cwd(), 'scripts', 'refresh-installed-agent-plans.ts'), 'utf-8');

  it('is a dry run unless --apply is passed, and --apply needs --user or --all-accounts', () => {
    expect(source).toContain("apply: argv.includes('--apply')");
    expect(source).toContain('--apply needs --user <uuid>');
  });

  it('delegates to refreshInstalledPlans and writes through the repository only', () => {
    expect(source).toContain('refreshInstalledPlans(');
    expect(source).toContain('repo: agentRepository');
    expect(source).not.toMatch(/supabaseServer|createClient|\.from\(/);
  });
});
