/**
 * The prompt states the rule the verifier enforces.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWELVE PROPOSALS, AND WHAT THEY SHOW
 *
 * Measured on 2026-12-06, every row `insight_hypotheses` has ever held:
 *
 *   unconfirmed  tautology            4   Dec 4 to Dec 6
 *   unconfirmed  no_groups_returned   3   Oct 6
 *   unconfirmed  condition_not_met    3   Oct 6
 *   pending                           2   Oct 6
 *
 * The December four are all the same sentence: "One of the services has
 * significantly fewer bookings than the others."
 *
 * That looks like the loop degrading and is the opposite. `isTautology` was
 * added AFTER October, because the October run confirmed a worthless finding —
 * "some services have more bookings than others" cleared the row floor on five
 * groups with a real 2.1x ratio and was worth nothing. So December's
 * rejections are the guard working, and October's two confirmations were the
 * false positives it now catches.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ACTUAL DEFECT
 *
 * The verifier refuses a `count` with no `where`. The prompt's RULES never
 * said so: it covered group_by, raw ids, `over`, claim-query agreement, the
 * catalog, row floors and figures in the claim, and not this. So the model
 * proposed the most obvious shape there is — count bookings per service — and
 * was refused every single time, four runs in a row, for a rule nobody had
 * told it.
 *
 * A model cannot avoid a rule it is not given. That is the fix: the verifier
 * stays the authority and still refuses, and the prompt stops spending a call
 * on a shape that can never pass.
 *
 * @module lib/business-os/insight/hypothesis/__tests__/thePromptKnowsWhatTheVerifierRefuses
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { stripComments } from '@/tests/helpers/source-scan';
import { isTautology } from '../verify';

const source = (p: string) => stripComments(readFileSync(join(process.cwd(), p), 'utf8'));

describe('isTautology, which is the rule being taught', () => {
  it('refuses a count with no filter', () => {
    expect(isTautology({ agg: { fn: 'count' } } as never)).toBe(true);
    expect(isTautology({ agg: { fn: 'count' }, where: [] } as never)).toBe(true);
  });

  it('accepts a count that filters, because that asks WHICH rows', () => {
    expect(
      isTautology({ agg: { fn: 'count' }, where: [{ field: 'status', eq: 'cancelled' }] } as never)
    ).toBe(false);
  });

  it('exempts sum and avg, which can legitimately come out flat', () => {
    expect(isTautology({ agg: { fn: 'sum', field: 'amount' } } as never)).toBe(false);
    expect(isTautology({ agg: { fn: 'avg', field: 'amount' } } as never)).toBe(false);
  });
});

describe('the prompt teaches it', () => {
  const prompt = source('lib/business-os/insight/hypothesis/HypothesisService.ts');

  it('tells the model a count needs a filter', () => {
    /*
     * Not a phrasing test: without this the model proposes the one shape that
     * can never pass, which is what four consecutive live runs did.
     */
    expect(prompt).toMatch(/COUNT WITH NO "where" IS REFUSED/);
  });

  it('says why, in the terms the verifier reasons in', () => {
    /*
     * The volume-versus-outcome distinction is the whole rule. A bare "add a
     * filter" would be obeyed by filtering on something irrelevant.
     */
    expect(prompt).toContain('count bookings per service');
    expect(prompt).toContain('count CANCELLED bookings per service');
  });

  it('states the sum and avg exemption, so a filter is not invented for them', () => {
    expect(prompt).toMatch(/"sum" or an "avg" needs none/);
  });

  it('still leaves the verifier as the authority', () => {
    /*
     * The prompt is advice to a model and cannot be trusted as a gate. The
     * refusal must stay in code, before the query runs.
     */
    const verifier = source('lib/business-os/insight/hypothesis/verify.ts');
    expect(verifier).toMatch(/if \(isTautology\(proposal\.query\)\)/);
    expect(verifier).toContain("reason: 'tautology'");
  });
});
