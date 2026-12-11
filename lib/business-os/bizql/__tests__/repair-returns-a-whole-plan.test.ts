/**
 * A repair must come back as a whole plan, and the frame has to say so.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Measured 2026-12-10. "how much does Tal Omer owe me in total?" answered
 * correctly in English and died in Hebrew and Spanish, with a plan that had ONE
 * step where the objection had asked for a second.
 *
 * Replaying that repair round against the real prompt — with the TWO problem
 * strings the measured plan actually drew — the old frame dropped the second
 * step in 8 runs of 9, in English as readily as in Hebrew, and the new frame
 * kept it in 9 of 9. So the defect is not about language: it is what a model
 * does with two objections at once, fixing the one it can edit in place and
 * dropping the step the other was about. Nothing in the frame said `emit_plan`
 * REPLACES the plan.
 *
 * A prompt's only testable surface is its text, so the sentence is exported and
 * asserted here rather than inferred from a model call. The A/B above is the
 * evidence that the text is the right text; this file is the guard that it does
 * not quietly lose a clause.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  repairInstruction,
  REPAIR_WANTS_THE_WHOLE_PLAN,
} from '@/lib/business-os/bizql/planner/Planner';

/** The problem string recorded verbatim in the he and es failures. */
const ROUTE_PROBLEM =
  `steps[0]: a money total that covers one of 2 declared routes. The request says "חייב", ` +
  `and 'contacts.owes_money' declares that this reaches a row by 2 routes — 'invoices' and ` +
  `'installments'. This step totals 'invoices' and NO step in this plan reads 'installments', ` +
  `so the figure is part of the answer presented as all of it. Add {"id":"s2","op":"compute",` +
  `"entity":"installments","agg":{"fn":"sum","field":"amount"},"where":[{"field":"status",` +
  `"op":"eq","value":{"$semantic":"unpaid"}}]}, repeat this step's other filters on it, and ` +
  `add the two values in the answer sentence: {= s1.value + s2.value }.`;

describe('the repair frame', () => {
  it('keeps "invalid" for a plan that cannot run', () => {
    const hard = repairInstruction([ROUTE_PROBLEM], false);
    expect(hard.startsWith('That plan is invalid:')).toBe(true);
    expect(hard).toContain(ROUTE_PROBLEM);
  });

  it('keeps the softer frame, and the clarification escape, for a plan that may not be what was asked', () => {
    const soft = repairInstruction(['answer.text is required. …'], true);
    expect(soft.startsWith('That plan may not be what was asked:')).toBe(true);
    expect(soft).toContain('`clarification`');
  });

  it('asks for the complete plan in both frames', () => {
    for (const soft of [true, false]) {
      expect(repairInstruction([ROUTE_PROBLEM], soft)).toContain(REPAIR_WANTS_THE_WHOLE_PLAN);
    }
  });

  it('names the two things a patch loses', () => {
    // A step it already had — reproduced, 8 runs of 9 — and the sentence, which
    // the measured failures were missing and the reproduction was not.
    expect(REPAIR_WANTS_THE_WHOLE_PLAN).toMatch(/every step you already emitted/);
    expect(REPAIR_WANTS_THE_WHOLE_PLAN).toMatch(/answer\.text/);
    expect(REPAIR_WANTS_THE_WHOLE_PLAN).toMatch(/user's own language/);
    expect(REPAIR_WANTS_THE_WHOLE_PLAN).toMatch(/not a patch/);
  });

  it('puts the instruction after the problems, so the last thing read is what to send', () => {
    const hard = repairInstruction([ROUTE_PROBLEM], false);
    expect(hard.indexOf(REPAIR_WANTS_THE_WHOLE_PLAN)).toBeGreaterThan(hard.indexOf(ROUTE_PROBLEM));
    expect(hard.trimEnd().endsWith(REPAIR_WANTS_THE_WHOLE_PLAN)).toBe(true);
  });

  it('lists every problem, one per line', () => {
    const hard = repairInstruction([ROUTE_PROBLEM, 'answer.text is required. …'], false);
    expect(hard).toContain(`- ${ROUTE_PROBLEM}`);
    expect(hard).toContain('- answer.text is required. …');
  });
});
