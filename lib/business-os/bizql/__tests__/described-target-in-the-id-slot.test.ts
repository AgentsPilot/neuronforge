/**
 * A described row written into `target.id`, and a refusal that quoted
 * `[object Object]`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Measured on the owner's live account, 2026-12-10. "refund the 50 dollars Tal
 * Omer paid" died on
 *
 *   steps[1]: target.id '[object Object]' is not a row id. Use an id returned
 *             by a find step.
 *
 * Nothing in our code stringified anything: `MutateQuery.target` types `id` as
 * a string, so an OBJECT put there was never narrowed, reached the uuid test,
 * and was interpolated into the message. The Spanish form of the same sentence
 * planned `target.find` and worked, so the grammar expresses this perfectly
 * well — only the SLOT was wrong, which is unsurprising when the schema offers
 * `id` first and `data` uses `{"$find":…}` for exactly this idea.
 *
 * Two defences, the same pair this file's neighbours use:
 *
 *   NORMALISE  a description in the id slot moves to `target.find`. One correct
 *              reading, which is the bar every rewrite in `normalizePlan` has
 *              to clear.
 *   SAY IT     anything else still fails, and the message now quotes the JSON
 *              the model actually emitted. A repair instruction about
 *              `[object Object]` cannot be followed by the thing that wrote it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { normalizePlan, validatePlan } from '@/lib/business-os/bizql/planner/validatePlan';

const refund = (target: unknown) =>
  ({
    steps: [
      {
        id: 's2',
        op: 'mutate',
        entity: 'transactions',
        action: 'refund',
        target,
        data: { amount: 50, reason: 'Client asked.' },
      },
    ],
    answer: { text: 'Refunding $50 to Tal Omer.' },
  }) as never;

/** The target the normaliser should have produced, read without a cast. */
const targetOf = (plan: unknown): { id?: unknown; find?: unknown } | undefined =>
  (plan as { steps: Array<{ target?: { id?: unknown; find?: unknown } }> }).steps[0].target;

const described = {
  where: [
    { relation: 'contact', quantifier: 'any', where: [{ field: 'first_name', op: 'eq', value: 'Tal' }] },
    { field: 'amount', op: 'eq', value: 50 },
  ],
};

describe('a description in the id slot moves to find', () => {
  it('accepts the {"$find":…} spelling', () => {
    const plan = refund({ id: { $find: described } });
    normalizePlan(plan);

    expect(targetOf(plan)).toEqual({ find: { where: described.where } });
    expect(validatePlan(plan, 'refund the 50 dollars Tal Omer paid')).toEqual([]);
  });

  it('accepts the bare {"where":…} spelling', () => {
    const plan = refund({ id: described });
    normalizePlan(plan);

    expect(targetOf(plan)).toEqual({ find: { where: described.where } });
    expect(validatePlan(plan, 'refund the 50 dollars Tal Omer paid')).toEqual([]);
  });

  it('leaves a literal id completely alone', () => {
    const id = '0f1e2d3c-4b5a-6978-8765-43210fedcba9';
    const plan = refund({ id });
    normalizePlan(plan);

    expect(targetOf(plan)).toEqual({ id });
  });

  it('does not touch a target that already has find', () => {
    const plan = refund({ id: { $find: described }, find: { where: [{ field: 'amount', op: 'eq', value: 1 }] } });
    normalizePlan(plan);

    // Overwriting one of them here would hide a plan that gave two answers to
    // "which row", so normalisation leaves it and validation objects. The
    // object in the id slot is reported, rather than "give one of the two":
    // one of the two is not a row id at all, which is the more useful thing to
    // be told.
    expect(targetOf(plan).id).toBeDefined();
    expect(targetOf(plan).find).toEqual({ where: [{ field: 'amount', op: 'eq', value: 1 }] });
    expect(validatePlan(plan, 'refund the 50 dollars Tal Omer paid').some((p) => /target\.id was given/.test(p))).toBe(true);
  });

  it('leaves an empty description to fail, rather than inventing a filter', () => {
    const plan = refund({ id: { $find: { where: [] } } });
    normalizePlan(plan);

    expect(targetOf(plan)).toEqual({ id: { $find: { where: [] } } });
  });
});

describe('what the refusal says when the object has no reading', () => {
  it('quotes the JSON instead of [object Object]', () => {
    const plan = refund({ id: { rows: 's1.rows' } });
    const problems = validatePlan(plan, 'refund the 50 dollars Tal Omer paid');

    expect(problems.some((p) => /\[object Object\]/.test(p))).toBe(false);
    const problem = problems.find((p) => /target\.id was given/.test(p))!;
    expect(problem).toContain('{"rows":"s1.rows"}');
    expect(problem).toMatch(/LITERAL id string/);
    expect(problem).toMatch(/"find":\{"where"/);
  });

  it('names the number it was handed, not a coercion of it', () => {
    const problem = validatePlan(refund({ id: 50 }), 'refund the 50 dollars Tal Omer paid').find((p) =>
      /target\.id was given/.test(p)
    )!;
    expect(problem).toContain('target.id was given 50');
  });

  it('still refuses a step reference written as a string', () => {
    // Unchanged behaviour: bulk is inexpressible however the target is written.
    const problems = validatePlan(refund({ id: 's1.rows.id' }), 'refund every payment from Tal');
    expect(problems.some((p) => /not a reference to another step/.test(p))).toBe(true);
  });
});
