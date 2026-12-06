/**
 * Assembling state does not create an agent.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT HAPPENED
 *
 * `installedAutomations` calls `ensureEssentialAutomations` BEFORE its read, on
 * purpose: a business opening the agents list should see the essential agents
 * in it rather than on their second visit. One automation is `essential` today,
 * `assess_refund_requests`, because a client asks for their money back through
 * the portal whether or not the owner has ever opened that list.
 *
 * That reasoning is about A PERSON LOOKING AT A LIST. But the same function was
 * reached by `buildBusinessState` and `buildProfile`, which assemble state for
 * the detection cron and for a model prompt. So `app/api/cron/insight-detect`
 * created agents as a side effect of READING, for every business, and so did
 * any script that called either.
 *
 * `scripts/insight-state-check.ts` described itself as READ-ONLY and created a
 * real `assess_refund_requests` agent on a live account on 2026-12-04. The
 * script was trusted because of its own header.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY SOURCE AND NOT BEHAVIOUR
 *
 * The failure is a shape: a call that omits the option gets the write back, and
 * it would pass every behavioural test because the install is idempotent and
 * silent once the agent exists. Only the first run on a fresh account shows it,
 * which is exactly the run nobody has in a test.
 *
 * Comments are stripped before matching, so the notes explaining this cannot
 * satisfy the test about it.
 *
 * ⚠️ Nothing is lost by the assemblers declining. The agents list and the
 * refund flow both still install, and a refund request reaches the refund
 * route, so an owner who never opens the list still gets the assessor the
 * moment a client asks for money back.
 *
 * @module lib/business-os/automations/__tests__/readingStateDoesNotInstallAnAgent.guard
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { stripComments } from '@/tests/helpers/source-scan';

const read = (p: string) => stripComments(readFileSync(join(process.cwd(), p), 'utf8'));

/** Files that ASSEMBLE state and must never install anything. */
const ASSEMBLERS = [
  'lib/business-os/insight/state/buildBusinessState.ts',
  'lib/business-os/insight/hypothesis/buildProfile.ts',
];

/** Files where a person is looking at a list, so the install belongs. */
const USER_FACING = [
  'app/api/business-os/automation-agents/route.ts',
  'app/api/book/manage/[token]/refund/route.ts',
];

describe('an assembler reads without installing', () => {
  it.each(ASSEMBLERS)('%s passes ensureEssentials: false', file => {
    const code = read(file);

    /* It calls the function at all, or this test proves nothing. */
    expect(code).toContain('installedAutomations(');

    /*
     * EVERY call must carry the option. A second call added later without it
     * puts the write straight back, and the cron is the caller that pays.
     */
    const calls = [...code.matchAll(/installedAutomations\(([^)]*)\)/g)].map(m => m[1]);
    expect(calls.length).toBeGreaterThan(0);
    for (const args of calls) {
      expect(args).toContain('ensureEssentials: false');
    }
  });
});

describe('the user-facing paths still install', () => {
  it.each(USER_FACING)('%s does not opt out', file => {
    const code = read(file);
    expect(code).toContain('installedAutomations(');
    /*
     * The other half of the invariant. If these ever opt out, an owner's first
     * view of the agents list is missing the agent that assesses refunds, and a
     * client's request sits unread — which is the reason `essential` exists.
     */
    expect(code).not.toContain('ensureEssentials: false');
  });
});

describe('the option itself', () => {
  const src = read('lib/business-os/automations/install.ts');

  it('defaults to installing, so the user-facing callers need no change', () => {
    /*
     * Default TRUE on purpose: the risk being guarded against is a READ that
     * writes, not a list that fails to install. An opt-out keeps every existing
     * caller correct and makes the quiet case the explicit one.
     */
    expect(src).toMatch(/ensureEssentials\s*!==\s*false/);
  });

  it('still guards the install behind automationApplies', () => {
    /*
     * Unchanged by this work and worth pinning: an essential agent is only
     * installed where the business can actually use it. Without it a contractor
     * with no payments had the refund agent reinstalled on every render.
     */
    expect(src).toContain('automationApplies');
  });
});
