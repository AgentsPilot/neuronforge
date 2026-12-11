/**
 * A figure presented as money OWED has to be built from the right rows.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE BUG, measured on the owner's live account on 2026-12-10.
 *
 *   "how much Tal Omer owe me in total"  ->  "Tal Omer owes you a total of
 *                                             $1,089.04."
 *
 * Against the database that is the sum of every invoice whose status is not
 * `paid`, to the cent: $534.04 genuinely overdue, plus $555.00 of refunded,
 * partially refunded and cancelled invoices — including one that was $70 with
 * $35 given back and contributed $70. It also omitted $352.04 of pending plan
 * periods that are never invoiced. The defensible figure is $886.08.
 *
 * Two errors in opposite directions, which is why the total looked plausible,
 * and why neither half could be spotted from the answer.
 *
 * WHY THE EXISTING CHECKS COULD NOT SEE IT. `validateSemanticTermNotBypassed`
 * reads POSITIVE membership only, on purpose: refusing `status neq "paid"` for
 * "any invoices past their due date?" exhausted the repair rounds and killed the
 * turn. That reasoning is sound and is pinned here as a negative, so this change
 * cannot quietly undo it.
 *
 * WHAT CHANGED IS THE TRIGGER, not the shape. A broad set in a LIST is four
 * extra rows under a heading the owner can read. A broad set in a TOTAL is a
 * wrong number with nothing on screen to notice it by. So these two checks fire
 * on a MONEY AGGREGATE and leave every `find` alone.
 *
 * No network and no mocks: `validatePlan` is pure and synchronous.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  isSoftProblem,
  shouldAskInstead,
  validatePlan,
  validatePlanWithAsks,
} from '../planner/validatePlan';
import type { Plan } from '../planner/Planner';

/** A money total, the shape the measured turn produced. */
const total = (where: unknown[], entity = 'invoices', field = 'amount', fn = 'sum'): Plan =>
  ({
    steps: [{ id: 's1', op: 'compute', entity, agg: { fn, field }, where }],
    answer: { text: 'They owe you {s1.value}.', primary_step: 's1' },
  }) as unknown as Plan;

const list = (where: unknown[], entity = 'invoices'): Plan =>
  ({
    steps: [{ id: 's1', op: 'find', entity, where }],
    answer: { text: 'Here they are: {s1.rows}', primary_step: 's1' },
  }) as unknown as Plan;

/** Who the question was about. Present in every measured plan for this class. */
const forTal = {
  relation: 'contact',
  quantifier: 'any',
  where: [{ field: 'first_name', op: 'eq', value: 'Tal' }],
};

const notPaid = { field: 'status', op: 'neq', value: 'paid' };
const unpaid = { field: 'status', op: 'eq', value: { $semantic: 'unpaid' } };

/** Each check's own problems, so an unrelated rule cannot mask a result. */
const wrongSet = (problems: string[]) =>
  problems.filter((p) => /a money total over a set the catalog does not declare/.test(p));
const missingRoute = (problems: string[]) =>
  problems.filter((p) => /a money total that covers one of \d+ declared routes/.test(p));

const ASKED = 'how much Tal Omer owe me in total';

// =============================================================================
describe('a money total must select exactly the declared set', () => {
  it('objects to the plan that produced $1,089.04', () => {
    const problems = wrongSet(validatePlan(total([forTal, notPaid]), ASKED));

    expect(problems).toHaveLength(1);
    // It names the term to use, the values it stands for, and what this filter
    // let in beyond them — all three are what the repair round acts on.
    expect(problems[0]).toMatch(/\{"\$semantic":"unpaid"\}/);
    expect(problems[0]).toMatch(/sent, overdue/);
    expect(problems[0]).toMatch(/refunded/);
    expect(problems[0]).toMatch(/partially_refunded/);
    expect(problems[0]).toMatch(/cancelled/);
  });

  it('is HARD, because a wrong figure about money is worse than a dead turn', () => {
    const problems = wrongSet(validatePlan(total([forTal, notPaid]), ASKED));

    expect(isSoftProblem(problems[0])).toBe(false);
    expect(shouldAskInstead(problems[0])).toBe(false);
  });

  it('raises no ask descriptor — there is nothing to ask, only a plan to fix', () => {
    const { asks } = validatePlanWithAsks(total([forTal, notPaid]), { message: ASKED });

    // The owner said "owe" plainly. Every descriptor here would belong to
    // another check; none may come from this one.
    expect(asks.filter((a) => wrongSet([a.problem]).length > 0)).toHaveLength(0);
  });

  it('objects in Hebrew and in Spanish, from the same declared cues', () => {
    expect(wrongSet(validatePlan(total([notPaid]), 'כמה טל עומר חייב לי בסך הכול?'))).toHaveLength(1);
    expect(wrongSet(validatePlan(total([notPaid]), '¿cuánto me debe Tal Omer en total?'))).toHaveLength(1);
  });

  it('objects on the OTHER route too, from the term pooled by name', () => {
    /*
     * `installments.status` declares the same `unpaid` term and no cues of its
     * own. Read per-field, the route check next door would invite a second step
     * this one cannot see — and `status neq "paid"` over plan periods reports
     * cancelled ones as owed: the same bug, on the other route, arrived at by
     * our own repair instruction.
     */
    const problems = wrongSet(validatePlan(total([notPaid], 'installments'), ASKED));

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/pending, overdue/);
  });

  it('objects to a literal that is a SUBSET nobody named', () => {
    // `eq "overdue"` omits everything sent and not yet late — the under-reporting
    // direction of the same mistake.
    const problems = wrongSet(
      validatePlan(total([{ field: 'status', op: 'eq', value: 'overdue' }]), ASKED)
    );

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/omits sent/);
  });
});

describe('what the exact-set check leaves alone', () => {
  it('a FIND of invoices past their due date — the turn this must not kill', () => {
    /*
     * THE NEGATIVE THAT DECIDED THE TRIGGER.
     *
     * `validateSemanticTermNotBypassed` declines negative operators because
     * refusing exactly this plan exhausted the repair rounds and the owner got
     * nothing. A list may be broader than the term; only a total may not.
     */
    expect(wrongSet(validatePlan(list([notPaid]), 'any invoices past their due date?'))).toHaveLength(0);
    expect(wrongSet(validatePlan(list([notPaid]), ASKED))).toHaveLength(0);
  });

  it('the shape being encouraged: eq {"$semantic":"unpaid"}', () => {
    expect(wrongSet(validatePlan(total([forTal, unpaid]), ASKED))).toHaveLength(0);
  });

  it('the same set written out as stored values', () => {
    const spelled = { field: 'status', op: 'in', value: ['sent', 'overdue'] };
    expect(wrongSet(validatePlan(total([forTal, spelled]), ASKED))).toHaveLength(0);
  });

  it('a money total with no cue in the message', () => {
    // "How much have I invoiced" is genuinely about every invoice, and objecting
    // here would buy a wasted repair round on a correct plan.
    expect(wrongSet(validatePlan(total([notPaid]), 'how much have I invoiced in total?'))).toHaveLength(0);
    expect(wrongSet(validatePlan(total([notPaid]), 'what is my total revenue?'))).toHaveLength(0);
  });

  it('a subset the owner NAMED, on a positive operator', () => {
    const overdueOnly = [{ field: 'status', op: 'eq', value: 'overdue' }];
    expect(
      wrongSet(validatePlan(total(overdueOnly), 'how much of what Tal owes me is overdue?'))
    ).toHaveLength(0);
  });

  it('but NOT a negative operator whose value the owner named', () => {
    /*
     * "what he owes that isn't paid" names `paid`, and `neq "paid"` still sums
     * every refunded and cancelled invoice. The word beside a negative operator
     * names the value EXCLUDED, never the set selected — which is the measured
     * bug phrased as a request.
     */
    expect(
      wrongSet(validatePlan(total([notPaid]), "how much does Tal owe me that isn't paid?"))
    ).toHaveLength(1);
  });

  it('a count, which is not an amount', () => {
    const counted = {
      steps: [{ id: 's1', op: 'compute', entity: 'invoices', agg: { fn: 'count' }, where: [notPaid] }],
      answer: { text: 'You have {s1.value}.', primary_step: 's1' },
    } as unknown as Plan;

    expect(wrongSet(validatePlan(counted, 'how many invoices does Tal owe me on?'))).toHaveLength(0);
  });

  it('a sum over a field that is not money', () => {
    const notMoney = total([notPaid], 'installments', 'installment_number');
    expect(wrongSet(validatePlan(notMoney, ASKED))).toHaveLength(0);
  });

  it('a set that cannot be read off the plan', () => {
    // A null test is not a membership test, so the selected set is unknowable —
    // and objecting to a shape we cannot see is how the first attempt at this
    // class refused correct plans until the turn died.
    const nullish = total([{ field: 'status', op: 'is_not_null' }]);
    expect(wrongSet(validatePlan(nullish, ASKED))).toHaveLength(0);
  });

  it('every plan validated without a message', () => {
    // Saved plans, tapped alternatives and the bench. None is a turn somebody
    // just typed, so there is nothing to compare against.
    expect(wrongSet(validatePlan(total([notPaid])))).toHaveLength(0);
  });
});

describe('it is not a rule about invoices', () => {
  /*
   * The whole reach of this check, enumerated from the catalog on 2026-12-10:
   * `invoices.status.unpaid` (13 declared cues), `installments.status.unpaid`
   * (the same cues, pooled by term name) and `bookings.status.upcoming`, whose
   * cues are DERIVED from the labels of its single member value — the mechanism
   * `cuesFor` already had. Nothing in the check names any of them, so a new
   * declared term with cues is covered the day it is written, and this test is
   * what proves the generality rather than asserting it.
   */
  const bookingMoney = (where: unknown[]) =>
    ({
      steps: [
        { id: 's1', op: 'compute', entity: 'bookings', agg: { fn: 'sum', field: 'payment_amount' }, where },
      ],
      answer: { text: 'They are worth {s1.value}.', primary_step: 's1' },
    }) as unknown as Plan;

  it('objects to a bookings total that is broader than the term the owner named', () => {
    const notCancelled = [{ field: 'status', op: 'neq', value: 'cancelled' }];
    const problems = wrongSet(
      validatePlan(bookingMoney(notCancelled), 'how much are my confirmed bookings worth?')
    );

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/\{"\$semantic":"upcoming"\}/);
  });

  it('and is silent on the same question asked exactly', () => {
    const upcoming = [{ field: 'status', op: 'eq', value: { $semantic: 'upcoming' } }];
    expect(
      wrongSet(validatePlan(bookingMoney(upcoming), 'how much are my confirmed bookings worth?'))
    ).toHaveLength(0);

    // And the route check has nothing to say: `bookings` is not one of the
    // routes any multi-route derived field declares.
    expect(
      missingRoute(validatePlan(bookingMoney(upcoming), 'how much are my confirmed bookings worth?'))
    ).toHaveLength(0);
  });
});

// =============================================================================
describe('every declared route must be totalled', () => {
  it('objects when only the invoice route is summed', () => {
    const problems = missingRoute(validatePlan(total([forTal, unpaid]), ASKED));

    expect(problems).toHaveLength(1);
    // The missing route, the fact that declares it, and the addition form the
    // catalog's own `meaning` already prescribes.
    expect(problems[0]).toMatch(/contacts\.owes_money/);
    expect(problems[0]).toMatch(/'installments'/);
    expect(problems[0]).toMatch(/\{= s1\.value \+ s2\.value \}/);
    // Catalog names only: a table name here would be a leak of the storage layer
    // into a repair instruction the model answers in catalog terms.
    expect(problems[0]).not.toMatch(/payment_plan_installments|payment_invoices/);
  });

  it('objects from the other side too, when only the plan periods are summed', () => {
    const problems = missingRoute(validatePlan(total([forTal, unpaid], 'installments'), ASKED));

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/'invoices'/);
  });

  it('objects in Hebrew and in Spanish', () => {
    expect(missingRoute(validatePlan(total([unpaid]), 'כמה טל עומר חייב לי בסך הכול?'))).toHaveLength(1);
    expect(missingRoute(validatePlan(total([unpaid]), '¿cuánto me debe Tal Omer en total?'))).toHaveLength(1);
  });

  it('is HARD and raises no ask', () => {
    const { problems, asks } = validatePlanWithAsks(total([forTal, unpaid]), { message: ASKED });
    const raised = missingRoute(problems);

    expect(isSoftProblem(raised[0])).toBe(false);
    expect(shouldAskInstead(raised[0])).toBe(false);
    expect(asks.filter((a) => missingRoute([a.problem]).length > 0)).toHaveLength(0);
  });

  it('names the step that HOLDS the total in the addition form', () => {
    // A plan that finds the person first and totals second: `s1` is a row set,
    // not a number, so `{= s1.value + … }` would be nonsense.
    const findThenTotal = {
      steps: [
        { id: 's1', op: 'find', entity: 'contacts', where: [{ field: 'first_name', op: 'eq', value: 'Tal' }] },
        { id: 's2', op: 'compute', entity: 'invoices', agg: { fn: 'sum', field: 'amount' }, where: [unpaid] },
      ],
      answer: { text: 'They owe {s2.value}.', primary_step: 's2' },
    } as unknown as Plan;

    const problems = missingRoute(validatePlan(findThenTotal, ASKED));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/\{= s2\.value \+ s3\.value \}/);
  });

  it('is silent once both routes are in the plan', () => {
    const both = {
      steps: [
        { id: 's1', op: 'compute', entity: 'invoices', agg: { fn: 'sum', field: 'amount' }, where: [forTal, unpaid] },
        { id: 's2', op: 'compute', entity: 'installments', agg: { fn: 'sum', field: 'amount' }, where: [forTal, unpaid] },
      ],
      answer: { text: 'Tal owes you {= s1.value + s2.value }.', primary_step: 's1' },
    } as unknown as Plan;

    expect(missingRoute(validatePlan(both, ASKED))).toHaveLength(0);
    expect(wrongSet(validatePlan(both, ASKED))).toHaveLength(0);
  });

  it('is satisfied by a step that READS the other route, not only one that sums it', () => {
    // A list of the periods puts them in front of the owner, which is the thing
    // that was missing. Refusing a plan that answers honestly in another shape
    // would be refusing an improvement.
    const listed = {
      steps: [
        { id: 's1', op: 'compute', entity: 'invoices', agg: { fn: 'sum', field: 'amount' }, where: [forTal, unpaid] },
        { id: 's2', op: 'find', entity: 'installments', where: [forTal, unpaid] },
      ],
      answer: { text: 'Invoices {s1.value}, plus these periods: {s2.rows}', primary_step: 's1' },
    } as unknown as Plan;

    expect(missingRoute(validatePlan(listed, ASKED))).toHaveLength(0);
  });
});

describe('what the route check leaves alone', () => {
  it('a money total with no cue in the message', () => {
    expect(missingRoute(validatePlan(total([unpaid]), 'how much have I invoiced in total?'))).toHaveLength(0);
  });

  it('a FIND, however the question was phrased', () => {
    expect(missingRoute(validatePlan(list([forTal, unpaid]), ASKED))).toHaveLength(0);
  });

  it('a derived field with ONE route, which cannot be half-answered', () => {
    const intake = {
      steps: [
        {
          id: 's1',
          op: 'compute',
          entity: 'invoices',
          agg: { fn: 'sum', field: 'amount' },
          where: [unpaid, { relation: 'contact', quantifier: 'any', where: [{ field: 'has_completed_intake', op: 'eq', value: true }] }],
        },
      ],
      answer: { text: 'They owe {s1.value}.', primary_step: 's1' },
    } as unknown as Plan;

    // Still one problem — the installments route — and not a second one about a
    // single-route field.
    expect(missingRoute(validatePlan(intake, ASKED))).toHaveLength(1);
  });

  it('every plan validated without a message', () => {
    expect(missingRoute(validatePlan(total([unpaid])))).toHaveLength(0);
  });
});

// =============================================================================
describe('the plan that answers the measured question', () => {
  it('passes both checks and nothing else objects to it', () => {
    /*
     * $534.04 of unpaid invoices + $352.04 of uncollected plan periods = the
     * $886.08 the owner worked out by hand. This is the plan that produces it,
     * and the whole cycle is pointless if the validator will not accept it.
     */
    const defensible = {
      steps: [
        {
          id: 's1',
          op: 'compute',
          entity: 'invoices',
          agg: { fn: 'sum', field: 'amount' },
          where: [forTal, unpaid],
        },
        {
          id: 's2',
          op: 'compute',
          entity: 'installments',
          agg: { fn: 'sum', field: 'amount' },
          where: [forTal, unpaid],
        },
      ],
      answer: { text: 'Tal Omer owes you {= s1.value + s2.value }.', primary_step: 's1' },
    } as unknown as Plan;

    expect(validatePlan(defensible, ASKED)).toEqual([]);
  });
});
