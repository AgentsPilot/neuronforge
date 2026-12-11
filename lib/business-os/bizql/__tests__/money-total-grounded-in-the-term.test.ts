/**
 * A money total built from the wrong rows is CORRECTED, not asked about.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DEAD END. `כמה כסף חייבים לי בסך הכל?` — "how much am I owed in total?" —
 * failed validation on 3 runs of 3 on 2026-12-10, where the English twin
 * answered correctly. The records show the three attempts being spent on real
 * progress and then running out:
 *
 *   attempt 0  sum(invoices.amount) over a status set that is not `unpaid`
 *   attempt 1  adds the second declared route — the route objection obeyed —
 *              and writes `installments.status eq "pending"` on it
 *   attempt 2  no attempts left
 *
 * `pending` is one of the two values `unpaid` stands for, so the total omits
 * every overdue plan period: a wrong figure about money, which is what the two
 * money checks exist to refuse. They refuse it, and with no attempts left the
 * owner reads "I didn't quite follow that".
 *
 * WHAT CHANGED. Those attempts were being spent on a substitution with exactly
 * one legal answer, which our own problem string already states outright:
 * "replace the 'status' filter with {"field":"status","op":"eq","value":
 * {"$semantic":"TERM"}}". `groundMoneyTotalsInDeclaredTerms` applies it before
 * validation, on the same gate the hard check uses, the way
 * `anchorizeInventedDates` has done for dates since the digit rule started
 * costing two repair rounds it could never win.
 *
 * SO WHAT THESE TESTS ARE ABOUT. Not "does it fix the measured plans" alone —
 * that is two cases. The rest pin what it must LEAVE ALONE, because this
 * function edits a plan: a pass that fired where the validator would not have
 * objected would be rewriting a plan that was right.
 *
 * No network, no mocks: both functions are pure and synchronous.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { groundMoneyTotalsInDeclaredTerms, validatePlan } from '../planner/validatePlan';
import type { Plan } from '../planner/Planner';

/** The owner's question, in the language that died. */
const HE_OWED = 'כמה כסף חייבים לי בסך הכל?';
const EN_OWED = 'how much am I owed in total?';

const sum = (entity: string, where: unknown[], field = 'amount'): Record<string, unknown> => ({
  id: 's1',
  op: 'compute',
  entity,
  agg: { fn: 'sum', field },
  where,
});

const planOf = (...steps: Array<Record<string, unknown>>): Plan =>
  ({
    steps,
    answer: { text: 'You are owed {s1.value}.', primary_step: 's1' },
  }) as unknown as Plan;

const unpaidTerm = { field: 'status', op: 'eq', value: { $semantic: 'unpaid' } };

const wrongSet = (problems: string[]) =>
  problems.filter((p) => /a money total over a set the catalog does not declare/.test(p));
const bypassed = (problems: string[]) =>
  problems.filter((p) => /a declared grouping was bypassed/.test(p));

const whereOf = (plan: Plan, index = 0) =>
  (plan.steps[index] as unknown as { where: unknown[] }).where;

describe('the measured dead end', () => {
  it('grounds attempt 0 — a total over every invoice that is not paid', () => {
    // $555.00 of refunded, partially refunded and cancelled invoices reported
    // as debt. The figure looked plausible, which is why nobody caught it.
    const plan = planOf(sum('invoices', [{ field: 'status', op: 'neq', value: 'paid' }]));

    expect(groundMoneyTotalsInDeclaredTerms(plan, HE_OWED)).toBe(1);
    expect(whereOf(plan)).toEqual([unpaidTerm]);
    expect(wrongSet(validatePlan(plan, HE_OWED))).toEqual([]);
  });

  it('grounds attempt 1 — the second route, filtered to one of its two values', () => {
    /*
     * The plan the repair actually produced. The hard part was right: both
     * declared routes are read and the sentence adds them. It then named a
     * stored value where the term belonged, and that one word cost the turn.
     */
    const plan = {
      steps: [
        { id: 's1', op: 'compute', entity: 'invoices', agg: { fn: 'sum', field: 'amount' }, where: [unpaidTerm] },
        {
          id: 's2',
          op: 'compute',
          entity: 'installments',
          agg: { fn: 'sum', field: 'amount' },
          where: [{ field: 'status', op: 'eq', value: 'pending' }],
        },
      ],
      answer: { text: 'You are owed {= s1.value + s2.value }.', primary_step: 's1' },
    } as unknown as Plan;

    expect(groundMoneyTotalsInDeclaredTerms(plan, HE_OWED)).toBe(1);
    expect(whereOf(plan, 1)).toEqual([unpaidTerm]);

    const problems = validatePlan(plan, HE_OWED);
    expect(wrongSet(problems)).toEqual([]);
    // The soft objection about the same predicate goes with it — the literal
    // it was about is no longer in the plan.
    expect(bypassed(problems)).toEqual([]);
  });

  it('is the same in every language, because the cue list is', () => {
    for (const message of [HE_OWED, EN_OWED, '¿cuánto me deben en total?']) {
      const plan = planOf(sum('invoices', [{ field: 'status', op: 'neq', value: 'paid' }]));
      expect(groundMoneyTotalsInDeclaredTerms(plan, message)).toBe(1);
      expect(whereOf(plan)).toEqual([unpaidTerm]);
    }
  });

  it('runs twice without doing anything the second time', () => {
    // It runs on every attempt, so it meets its own output constantly.
    const plan = planOf(sum('invoices', [{ field: 'status', op: 'neq', value: 'paid' }]));

    expect(groundMoneyTotalsInDeclaredTerms(plan, HE_OWED)).toBe(1);
    expect(groundMoneyTotalsInDeclaredTerms(plan, HE_OWED)).toBe(0);
  });
});

describe('what it must leave alone', () => {
  it('a find, however broad', () => {
    // Four extra rows under a heading the owner can read is the tolerable case
    // this whole design turns on. Refusing `neq "paid"` in a list killed the
    // due-date turn once already.
    const plan = planOf({
      id: 's1',
      op: 'find',
      entity: 'invoices',
      where: [{ field: 'status', op: 'neq', value: 'paid' }],
    });

    expect(groundMoneyTotalsInDeclaredTerms(plan, HE_OWED)).toBe(0);
    expect(whereOf(plan)).toEqual([{ field: 'status', op: 'neq', value: 'paid' }]);
  });

  it('a total about a set nobody called owed', () => {
    // "how much have I invoiced in total" is genuinely about every invoice.
    const plan = planOf(sum('invoices', [{ field: 'status', op: 'neq', value: 'draft' }]));

    expect(groundMoneyTotalsInDeclaredTerms(plan, 'what have I invoiced in total?')).toBe(0);
  });

  it('a narrower set the owner asked for by name', () => {
    // "how much of what I am owed is overdue" is their question, not our term.
    const plan = planOf(sum('invoices', [{ field: 'status', op: 'eq', value: 'overdue' }]));

    expect(
      groundMoneyTotalsInDeclaredTerms(plan, 'how much of what I am owed is overdue?')
    ).toBe(0);
    expect(whereOf(plan)).toEqual([{ field: 'status', op: 'eq', value: 'overdue' }]);
  });

  it('a predicate under a negation or a disjunction', () => {
    /*
     * Substituting inside `not` would invert the measured bug rather than fix
     * it, and inside `or` the term would change which rows the branch admits.
     * Both are left to the repair round exactly as before.
     */
    for (const where of [
      [{ not: { field: 'status', op: 'eq', value: 'paid' } }],
      [{ or: [{ field: 'status', op: 'eq', value: 'draft' }, { field: 'status', op: 'eq', value: 'cancelled' }] }],
    ]) {
      const plan = planOf(sum('invoices', where));
      const before = JSON.stringify(plan);

      expect(groundMoneyTotalsInDeclaredTerms(plan, HE_OWED)).toBe(0);
      expect(JSON.stringify(plan)).toBe(before);
    }
  });

  it('a plan with no utterance to compare against', () => {
    // A saved plan being re-validated, the eval harness, a tapped alternative.
    // None of them is a turn somebody just typed, and a substitution justified
    // by a cue cannot be made without one.
    const plan = planOf(sum('invoices', [{ field: 'status', op: 'neq', value: 'paid' }]));

    expect(groundMoneyTotalsInDeclaredTerms(plan, undefined)).toBe(0);
  });

  it('a count, which is not money', () => {
    // "how many invoices am I owed on" — a slightly broad count is the
    // tolerable case; MONEY_TOTAL_FNS is what draws that line.
    const plan = planOf({
      id: 's1',
      op: 'compute',
      entity: 'invoices',
      agg: { fn: 'count' },
      where: [{ field: 'status', op: 'neq', value: 'paid' }],
    });

    expect(groundMoneyTotalsInDeclaredTerms(plan, HE_OWED)).toBe(0);
  });
});

describe('the problem string the repair round still reads', () => {
  it('survived being separated from the finding, verbatim', () => {
    // The message is the only thing a repair round has to act on, and it is now
    // built from a finding rather than in the loop that detects one. Its text
    // is load-bearing: it names the exact predicate to write.
    const plan = planOf(sum('invoices', [{ field: 'status', op: 'neq', value: 'paid' }]));
    const [problem] = wrongSet(validatePlan(plan, HE_OWED));

    expect(problem).toContain('steps[0]: a money total over a set the catalog does not declare');
    expect(problem).toContain('the request says "חייב"');
    expect(problem).toContain(`'invoices.status' declares as 'unpaid' (sent, overdue)`);
    expect(problem).toContain('{"field":"status","op":"eq","value":{"$semantic":"unpaid"}}');
  });
});
