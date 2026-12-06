/**
 * `ensureEssentials: false` really does skip the install.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS NEEDS A BEHAVIOURAL TEST AND NOT ONLY A SOURCE GUARD
 *
 * The sibling guard proves every ASSEMBLER passes the option. This proves the
 * option does what its name says, which is the three lines the whole fix rests
 * on. A guard that checks call sites against a flag that silently ignores them
 * would be the same class of defect as the `minSamples` field that looked like
 * a guard and was read by nothing.
 *
 * It also cannot be verified on live data, and that is worth recording: every
 * account that qualifies for the essential agent already has it, and the four
 * without it have no paid invoices, so `automationApplies` refuses them anyway.
 * The population is saturated, so there is no observation left to make — only
 * this.
 *
 * `automationApplies` is the probe. It is the first per-automation call the
 * installer makes, so if it is never reached, nothing was installed.
 *
 * @module lib/business-os/automations/__tests__/theOptOutActuallyOptsOut
 */

const applies = jest.fn();

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('@/lib/business-os/gaps/automationApplies', () => ({
  automationApplies: (...args: unknown[]) => applies(...args),
}));

jest.mock('@/lib/repositories/AgentRepository', () => ({
  agentRepository: {
    /* No agents installed, so the installer has every reason to act. */
    findScheduled: jest.fn(async () => ({ data: [], error: null })),
  },
}));

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { installedAutomations } from '../install';

beforeEach(() => {
  applies.mockReset();
  /* Say yes, so nothing is skipped for a reason other than the option. */
  applies.mockResolvedValue(true);
});

describe('installedAutomations', () => {
  it('does not reach the installer when essentials are declined', async () => {
    await installedAutomations('u1', { ensureEssentials: false });

    expect(applies).not.toHaveBeenCalled();
  });

  it('reaches the installer by default, so the agents list is unchanged', async () => {
    /*
     * The other half. An opt-out that also silenced the default would break an
     * owner's first view of the agents list, which is the reason `essential`
     * exists at all.
     */
    await installedAutomations('u1');

    expect(applies).toHaveBeenCalled();
  });

  it('reaches the installer when essentials are asked for explicitly', async () => {
    await installedAutomations('u1', { ensureEssentials: true });

    expect(applies).toHaveBeenCalled();
  });
});
