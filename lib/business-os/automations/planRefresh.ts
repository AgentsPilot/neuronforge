/**
 * Bring installed automation agents up to their current catalogue plan.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS (Learning Loop Phase A, slice 3; workplan §2.5, ENV-4; SA SR-10)
 *
 * An installed agent runs the copy of its plan stored in `agents.pilot_steps`,
 * not the `*.steps.json` file. `install.ts` brings a copy up to date only when
 * that owner next opens the agents list or reinstalls, so a corrected plan can
 * sit undeployed on a running agent indefinitely. Slice 3 adds a step to both
 * receptionist plans; this is how running installs receive it, from
 * `scripts/refresh-installed-agent-plans.ts`, after the deploy is Ready.
 *
 * WHAT IT WRITES, AND WHAT IT DOES NOT
 *
 * Exactly what `install.ts`'s private `refreshPlan` writes: `pilot_steps`, then
 * `planVersion` and `plan_refreshed_at` inside
 * `agent_config.business_os_automation`. Status, cadence, inputs, tags and the
 * grant are untouched. A row whose fingerprint already matches is not written.
 *
 * EACH ROW GETS ITS OWN PLAN (SR-10). The plan comes from the catalogue entry
 * named in the row's own `agent_config.business_os_automation.id`, never from
 * the command line, so an Outlook install can never receive the Gmail plan.
 * A row whose tag disagrees with its config (mid-repoint) is skipped and
 * reported, not guessed at: `install.ts`'s repoint owns that repair.
 *
 * DRY RUN BY DEFAULT. `apply: false` reads and reports and writes nothing.
 *
 * NEVER THE CHAT EVAL ACCOUNT unless it is named explicitly (memory: that
 * account backs `npm run eval:chat`).
 *
 * ONE DEFINITION. `install.ts`'s `refreshPlan` (the owner-path refresh on
 * install, resume and the agents-list read) delegates its write to
 * `refreshOneInstall` here, so the operator script and the product path write
 * a plan the same way (SA code review, slice 3, ruling S3-2).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  AUTOMATION_AGENT_TAG,
  automationAgentTag,
  planVersion,
  type AutomationAgent,
} from './types';

/** The Business OS chat eval account. Excluded unless named explicitly. */
export const CHAT_EVAL_ACCOUNT_ID = 'b509258d-0f79-43df-9ac0-0942086b0b58';

/** One installed agent, as the operator read returns it. */
export interface InstalledAgentRow {
  id: string;
  user_id: string;
  tags: string[] | null;
  agent_config: Record<string, unknown> | null;
}

type RepoResult<T> = { data: T | null; error: Error | null };

/** The three repository calls this needs; `agentRepository` satisfies it. */
export interface PlanRefreshRepository {
  findLiveByTagForOperator(
    tag: string,
    options?: { userId?: string }
  ): Promise<RepoResult<InstalledAgentRow[]>>;
  updatePilotSteps(id: string, userId: string, pilotSteps: unknown): Promise<RepoResult<unknown>>;
  update(
    id: string,
    userId: string,
    input: { agent_config: Record<string, unknown> }
  ): Promise<RepoResult<unknown>>;
}

export type PlanRefreshDecision =
  | { kind: 'not_requested' }
  | { kind: 'unknown_automation'; configId: string | null }
  | { kind: 'inconsistent'; automationId: string }
  | { kind: 'current'; automationId: string; version: string }
  | { kind: 'stale'; automationId: string; from: string | null; to: string; automation: AutomationAgent };

function installedConfig(row: InstalledAgentRow): Record<string, unknown> {
  const config = (row.agent_config ?? {}) as Record<string, unknown>;
  return (config.business_os_automation ?? {}) as Record<string, unknown>;
}

/**
 * What this one row needs, decided from the row alone. Pure.
 *
 * `requested` narrows which automations are refreshed at all; it never chooses
 * the plan. The plan is the catalogue entry the row's own config names.
 */
export function planRefreshFor(
  row: InstalledAgentRow,
  catalogue: readonly AutomationAgent[],
  requested: ReadonlySet<string>
): PlanRefreshDecision {
  const installed = installedConfig(row);
  const configId = typeof installed.id === 'string' ? installed.id : null;

  if (!configId) return { kind: 'unknown_automation', configId: null };
  if (!requested.has(configId)) return { kind: 'not_requested' };

  const automation = catalogue.find(a => a.id === configId);
  if (!automation) return { kind: 'unknown_automation', configId };

  /* The tag and the config must name the same automation. */
  if (!(row.tags ?? []).includes(automationAgentTag(automation.id))) {
    return { kind: 'inconsistent', automationId: automation.id };
  }

  const to = planVersion(automation.steps);
  const from = typeof installed.planVersion === 'string' ? installed.planVersion : null;

  if (from === to) return { kind: 'current', automationId: automation.id, version: to };
  return { kind: 'stale', automationId: automation.id, from, to, automation };
}

/**
 * Write one stale install: the steps first, then the fingerprint, as
 * `refreshPlan` does. A failed steps write leaves the row exactly as it was.
 */
export async function refreshOneInstall(
  repo: PlanRefreshRepository,
  row: InstalledAgentRow,
  automation: AutomationAgent,
  now: Date = new Date()
): Promise<
  { ok: true } | { ok: false; failedAt: 'pilot_steps' | 'agent_config'; error: Error | null }
> {
  const { error: stepsError } = await repo.updatePilotSteps(row.id, row.user_id, automation.steps);
  if (stepsError) return { ok: false, failedAt: 'pilot_steps', error: stepsError };

  const config = (row.agent_config ?? {}) as Record<string, unknown>;
  const { error: configError } = await repo.update(row.id, row.user_id, {
    agent_config: {
      ...config,
      business_os_automation: {
        ...installedConfig(row),
        planVersion: planVersion(automation.steps),
        plan_refreshed_at: now.toISOString(),
      },
    },
  });
  if (configError) return { ok: false, failedAt: 'agent_config', error: configError };

  return { ok: true };
}

export interface PlanRefreshReport {
  apply: boolean;
  scanned: number;
  /** Rows on the chat eval account, left out because it was not named. */
  excludedEvalAccount: number;
  current: Array<{ agentId: string; automationId: string }>;
  stale: Array<{ agentId: string; automationId: string; from: string | null; to: string }>;
  updated: string[];
  failed: Array<{ agentId: string; failedAt: 'pilot_steps' | 'agent_config' }>;
  skipped: Array<{ agentId: string; reason: 'unknown_automation' | 'inconsistent' }>;
}

export interface PlanRefreshOptions {
  repo: PlanRefreshRepository;
  catalogue: readonly AutomationAgent[];
  /** Catalogue ids to refresh. Each row still gets the plan its own config names. */
  automationIds: readonly string[];
  /** One account only. The chat eval account is included only when named here. */
  userId?: string;
  apply: boolean;
  now?: Date;
}

/**
 * Find every install of the requested automations whose plan is behind, and
 * (with `apply`) bring each up to date. Reports agents by id only.
 */
export async function refreshInstalledPlans(options: PlanRefreshOptions): Promise<PlanRefreshReport> {
  const requested = new Set(options.automationIds);
  const report: PlanRefreshReport = {
    apply: options.apply,
    scanned: 0,
    excludedEvalAccount: 0,
    current: [],
    stale: [],
    updated: [],
    failed: [],
    skipped: [],
  };

  const { data: rows, error } = await options.repo.findLiveByTagForOperator(
    AUTOMATION_AGENT_TAG,
    options.userId ? { userId: options.userId } : undefined
  );
  if (error || !rows) {
    throw new Error(`Could not list installed automation agents: ${error?.message ?? 'no data'}`);
  }

  for (const row of rows) {
    /* Belt and braces: the read was narrowed, and the narrowing is re-checked. */
    if (options.userId && row.user_id !== options.userId) continue;
    if (row.user_id === CHAT_EVAL_ACCOUNT_ID && options.userId !== CHAT_EVAL_ACCOUNT_ID) {
      report.excludedEvalAccount += 1;
      continue;
    }

    const decision = planRefreshFor(row, options.catalogue, requested);
    if (decision.kind === 'not_requested') continue;

    report.scanned += 1;

    if (decision.kind === 'unknown_automation' || decision.kind === 'inconsistent') {
      report.skipped.push({ agentId: row.id, reason: decision.kind });
      continue;
    }
    if (decision.kind === 'current') {
      report.current.push({ agentId: row.id, automationId: decision.automationId });
      continue;
    }

    report.stale.push({
      agentId: row.id,
      automationId: decision.automationId,
      from: decision.from,
      to: decision.to,
    });

    if (!options.apply) continue;

    // eslint-disable-next-line no-await-in-loop -- one install at a time keeps a failure readable
    const outcome = await refreshOneInstall(options.repo, row, decision.automation, options.now);
    if (outcome.ok) report.updated.push(row.id);
    else report.failed.push({ agentId: row.id, failedAt: outcome.failedAt });
  }

  return report;
}
