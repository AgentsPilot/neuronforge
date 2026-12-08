/**
 * `hideWhatAgentsHandle` hides what agents handle — all of it, not one gap.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DEFECT
 *
 * `findGaps` paid for `agentCoverage(userId)` and threaded it to all fourteen
 * definitions. Exactly ONE, `invoice_unpaid`, declared the third parameter. The
 * other thirteen take `(userId, now)` and ignore it, so the option hid almost
 * nothing — and `quote_awaiting_client` kept appearing on the owner's errand
 * list while `follow_up_stalled_deals` was chasing those very quotes on a
 * schedule she had set.
 *
 * Thirteen of fourteen chances to opt in had been missed, which is the usual
 * fate of a rule that every new definition must remember. So the rule moved to
 * the one place that holds both the gap id and the coverage map.
 *
 * A definition that DOES reason about coverage keeps its own, finer answer:
 * `invoice_unpaid` annotates rows `handledBy: 'chaser' | 'agent'` rather than
 * dropping them, which is better than hiding. Arity is how the two are told
 * apart.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { GAP_DEFINITIONS } from '../definitions';

const ROOT = join(__dirname, '..', '..', '..', '..');
const strip = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
const FIND_GAPS = strip(readFileSync(join(ROOT, 'lib/business-os/gaps/findGaps.ts'), 'utf8'));

describe('the rule lives in one place', () => {
  it('findGaps itself decides, not each definition', () => {
    /* Since Learning Loop Phase A slice 4 the central test asks the
       resolver's agent half (`agentHandlingGap`), which keys on the same
       declared `coversGap` the old `coverage.has(definition.id)` did. */
    expect(FIND_GAPS).toContain('agentHandlingGap(definition.id');
    expect(FIND_GAPS).toContain('definition.find.length >= 3');
  });

  it('still lets a definition that reasons about coverage keep its own answer', () => {
    /*
     * `invoice_unpaid` annotates rather than drops. Overriding it here would
     * replace a better answer with a blunter one.
     */
    expect(FIND_GAPS).toContain('!definitionReadsCoverage');
  });
});

describe('the catalogue', () => {
  it('still has definitions that do NOT read coverage, which is why this matters', () => {
    /*
     * If every definition took the parameter the central rule would be
     * redundant. It is not: this is the count that made the option inert.
     */
    const blind = GAP_DEFINITIONS.filter(d => d.find.length < 3);

    expect(blind.length).toBeGreaterThan(5);
  });

  it('exactly one definition reasons about coverage itself', () => {
    const aware = GAP_DEFINITIONS.filter(d => d.find.length >= 3).map(d => d.id);

    expect(aware).toEqual(['invoice_unpaid']);
  });

  it('every gap an agent can cover is now either aware or centrally filtered', async () => {
    /*
     * The three agents that declare `coversGap`. Before this change, two of
     * the three covered a gap that ignored them.
     */
    const { AUTOMATION_AGENTS } = await import('@/lib/business-os/automations/catalog');
    const covered = AUTOMATION_AGENTS.map(a => a.coversGap).filter(Boolean) as string[];

    expect(covered.length).toBeGreaterThanOrEqual(3);

    for (const gapId of covered) {
      const definition = GAP_DEFINITIONS.find(d => d.id === gapId);
      if (!definition) continue;
      /* Either it reads coverage itself, or findGaps drops it. Both are fine. */
      const handled = definition.find.length >= 3 || FIND_GAPS.includes('agentHandlingGap(definition.id');
      expect(handled).toBe(true);
    }
  });
});
