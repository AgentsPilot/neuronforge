/**
 * Bring installed automation agents up to their current plan.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Learning Loop Phase A, slice 3 (workplan §2.5, ENV-4; SA SR-10). An installed
 * agent runs its own copy of its plan from `agents.pilot_steps`; editing a
 * `*.steps.json` file changes nothing on a running agent until its owner next
 * opens the agents list. This finds every install that is behind and, only with
 * `--apply`, writes the current plan onto it. The work is in
 * `lib/business-os/automations/planRefresh.ts`; this file only parses
 * arguments and prints.
 *
 * ⚠️ `.env.local` points at the LIVE database. A dry run reads production; an
 *    `--apply` WRITES production. Run `--apply` only after the deploy carrying
 *    the new plan step is Ready: a plan that calls an action the deployed code
 *    does not have yet fails inside a cron where nobody is watching.
 *
 * Usage (dry run is the default and writes nothing):
 *
 *   npx tsx --import ./scripts/env-preload.ts scripts/refresh-installed-agent-plans.ts \
 *     --automation draft_client_replies,draft_client_replies_outlook
 *
 *   # first write: the designated test account only, then probe it
 *   ... --automation draft_client_replies,draft_client_replies_outlook --user <test-account-uuid> --apply
 *
 *   # then every account (the chat eval account stays excluded)
 *   ... --automation draft_client_replies,draft_client_replies_outlook --all-accounts --apply
 *
 * Rules the arguments enforce:
 *   · `--apply` needs exactly one of `--user <uuid>` or `--all-accounts`, so an
 *     all-account write is never the result of a forgotten flag;
 *   · each install receives the plan its OWN config names, never the one on
 *     the command line (`--automation` only chooses which to look at);
 *   · the chat eval account is excluded unless it is the `--user` named;
 *   · output names agents by id only, never an owner.
 *
 * Done when a second `--apply` reports 0 updated (the probe for idempotency).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { z } from 'zod';
import { AUTOMATION_AGENTS } from '@/lib/business-os/automations/catalog';
import { refreshInstalledPlans } from '@/lib/business-os/automations/planRefresh';
import { agentRepository } from '@/lib/repositories/AgentRepository';

const argsSchema = z
  .object({
    automation: z
      .string()
      .min(1, '--automation is required (comma-separated catalogue ids)')
      .transform(value => value.split(',').map(id => id.trim()).filter(Boolean)),
    user: z.string().uuid('--user must be an account uuid').optional(),
    allAccounts: z.boolean(),
    apply: z.boolean(),
  })
  .superRefine((args, ctx) => {
    const known = new Set(AUTOMATION_AGENTS.map(a => a.id as string));
    for (const id of args.automation) {
      if (!known.has(id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Unknown automation id: ${id}` });
      }
    }
    if (args.user && args.allAccounts) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Use --user or --all-accounts, not both' });
    }
    if (args.apply && !args.user && !args.allAccounts) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '--apply needs --user <uuid> (the test account first) or --all-accounts',
      });
    }
  });

function readArgs(argv: string[]): z.input<typeof argsSchema> {
  const valueOf = (name: string): string | undefined => {
    const inline = argv.find(a => a.startsWith(`--${name}=`));
    if (inline) return inline.slice(name.length + 3);
    const at = argv.indexOf(`--${name}`);
    return at >= 0 ? argv[at + 1] : undefined;
  };

  return {
    automation: valueOf('automation') ?? '',
    user: valueOf('user'),
    allAccounts: argv.includes('--all-accounts'),
    apply: argv.includes('--apply'),
  };
}

async function main(): Promise<void> {
  const parsed = argsSchema.safeParse(readArgs(process.argv.slice(2)));
  if (!parsed.success) {
    for (const issue of parsed.error.issues) console.error(`✗ ${issue.message}`);
    process.exitCode = 2;
    return;
  }
  const args = parsed.data;

  console.log(args.apply ? 'MODE  apply (writes pilot_steps)' : 'MODE  dry run (writes nothing)');
  console.log(`SCOPE ${args.user ? 'one account' : 'all accounts (chat eval account excluded)'}`);
  console.log(`LOOK  ${args.automation.join(', ')}\n`);

  const report = await refreshInstalledPlans({
    repo: agentRepository,
    catalogue: AUTOMATION_AGENTS,
    automationIds: args.automation,
    userId: args.user,
    apply: args.apply,
  });

  for (const row of report.stale) {
    const done = report.updated.includes(row.agentId)
      ? 'updated'
      : report.failed.find(f => f.agentId === row.agentId)
        ? 'FAILED'
        : 'behind';
    console.log(`${done.padEnd(8)} ${row.agentId}  ${row.automationId}  ${row.from ?? '(none)'} -> ${row.to}`);
  }
  for (const row of report.skipped) console.log(`skipped  ${row.agentId}  ${row.reason}`);
  for (const row of report.failed) console.log(`failed   ${row.agentId}  at ${row.failedAt}`);

  console.log(
    `\nscanned ${report.scanned} · current ${report.current.length} · behind ${report.stale.length}` +
      ` · updated ${report.updated.length} · failed ${report.failed.length} · skipped ${report.skipped.length}` +
      (report.excludedEvalAccount ? ` · eval account rows excluded ${report.excludedEvalAccount}` : '')
  );

  if (!args.apply && report.stale.length > 0) {
    console.log('\nDry run: nothing was written. Re-run with --user <uuid> --apply (test account first).');
  }
  if (report.failed.length > 0) process.exitCode = 1;
}

main().catch(err => {
  console.error('✗', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
