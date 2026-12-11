/**
 * A write's target is a filter too, and every rewrite stopped short of it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MEASURED 2026-12-10, with no model call: the SAME predicate was legal in a
 * read and illegal in a write.
 *
 *   {"field":"status","op":"eq","value":{"$semantic":"no_show"}}
 *     in step.where         -> unwrapped to "no_show", 0 problems
 *     in target.find.where  -> untouched, "'no_show' is not a semantic term for
 *                              'bookings.status'. The only terms are: upcoming."
 *
 * That was the second objection on "Tal Omer no se presentó a su cita", which
 * had already reached the right action. `normalizePlan` walked `step.where` and
 * nothing else, so a mutate's target was held to a STRICTER grammar than a
 * read — backwards, because the target is the one place the owner cannot
 * retry: the turn dies before the confirmation card is drawn.
 *
 * The maths operators were worse there. `{"field":"start_time",">=":"…"}` in a
 * target refused with "'undefined' is not a valid operator", quoting a
 * coercion of ours rather than anything the model wrote — the same defect class
 * as `target.id '[object Object]'` in this file's neighbour.
 *
 * And the id slot. `{"field":"contact_id","op":"eq","value":"Tal Omer"}` was
 * refused with "Copy the id EXACTLY as it appears — 8-4-4-4-12 hex characters —
 * or filter on something else instead": advice that names nothing, and whose
 * first half points the repair at inventing a uuid for a person's name. The
 * relation that carries the name is one catalog lookup away, and
 * `target.find.where` accepts a relation predicate already — verified, 0
 * problems, with one name field and with two. Not rewritten automatically: a
 * label spanning `first_name` and `last_name` has to be SPLIT to be used, and
 * choosing that split is inference, not normalisation.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { normalizePlan, validatePlan } from '@/lib/business-os/bizql/planner/validatePlan';

const write = (where: unknown, action = 'no_show') =>
  ({
    steps: [
      {
        id: 's1',
        op: 'mutate',
        entity: 'bookings',
        action,
        target: { find: { where } },
      },
    ],
    answer: { text: 'Done.', primary_step: 's1' },
  }) as never;

const targetWhere = (plan: unknown) =>
  (plan as { steps: Array<{ target: { find: { where: unknown } } }> }).steps[0].target.find.where;

describe('the normalisations a read gets, a write target gets too', () => {
  it('unwraps an enum value dressed as a semantic term', () => {
    const plan = write([{ field: 'status', op: 'eq', value: { $semantic: 'no_show' } }]);
    normalizePlan(plan);

    expect(targetWhere(plan)).toEqual([{ field: 'status', op: 'eq', value: 'no_show' }]);
    expect(validatePlan(plan, 'Tal Omer no se presentó a su cita')).toEqual([]);
  });

  it('translates a maths operator', () => {
    const plan = write([{ field: 'start_time', '>=': '2026-12-01' }], 'complete');
    normalizePlan(plan);

    expect(targetWhere(plan)).toEqual([
      { field: 'start_time', op: 'gte', value: '2026-12-01' },
    ]);
  });

  it('wraps a lone predicate object into the array it belongs in', () => {
    const plan = write({ field: 'status', op: 'eq', value: 'confirmed' }, 'complete');
    normalizePlan(plan);

    expect(targetWhere(plan)).toEqual([{ field: 'status', op: 'eq', value: 'confirmed' }]);
  });

  it('supplies the only operator a field-and-value pair can mean', () => {
    const plan = write([{ field: 'status', value: 'confirmed' }], 'complete');
    normalizePlan(plan);

    expect(targetWhere(plan)).toEqual([{ field: 'status', op: 'eq', value: 'confirmed' }]);
  });

  /*
   * A REAL semantic term must survive. `upcoming` is declared on
   * `bookings.status` and means more than one value, so unwrapping it would
   * narrow the write's target to one of them.
   */
  it('leaves a genuine semantic term wrapped', () => {
    const plan = write([{ field: 'status', op: 'eq', value: { $semantic: 'upcoming' } }], 'cancel');
    normalizePlan(plan);

    expect(targetWhere(plan)).toEqual([
      { field: 'status', op: 'eq', value: { $semantic: 'upcoming' } },
    ]);
  });

  /*
   * A `$find` in `data` describes a row of ANOTHER entity, so only the
   * entity-blind rewrites may reach it. An operator alias is one; an enum
   * unwrap keyed on the step's entity would be a wrong answer dressed as a fix.
   */
  it('translates an operator inside a $find in data, without reading it as this entity', () => {
    const plan = {
      steps: [
        {
          id: 's1',
          op: 'mutate',
          entity: 'bookings',
          action: 'create',
          data: {
            contact_id: { $find: { where: [{ field: 'first_name', eq: 'Tal' }] } },
          },
        },
      ],
      answer: { text: 'Booked.', primary_step: 's1' },
    } as never;
    normalizePlan(plan);

    expect(
      (plan as unknown as { steps: Array<{ data: { contact_id: { $find: { where: unknown } } } }> })
        .steps[0].data.contact_id.$find.where
    ).toEqual([{ field: 'first_name', op: 'eq', value: 'Tal' }]);
  });
});

describe('a name in an id slot is told where the name belongs', () => {
  const refusal = (value: string) => {
    const plan = write([{ field: 'contact_id', op: 'eq', value }], 'complete');
    normalizePlan(plan);
    return validatePlan(plan, 'marca mi reserva con Tal Omer como completada').join(' ');
  };

  it('names the relation to travel instead', () => {
    const said = refusal('Tal Omer');

    expect(said).toContain("'Tal Omer' is not a valid id for 'bookings.contact_id'");
    expect(said).toContain("relation 'contact'");
    expect(said).toContain('"relation":"contact","quantifier":"any"');
  });

  it('lists fields of the related entity that can be searched', () => {
    const said = refusal('Tal Omer');

    expect(said).toContain('first_name');
    expect(said).toContain('last_name');
  });

  /*
   * The advice it must NOT give. "Copy the id exactly" sent the repair looking
   * for a uuid that does not exist anywhere in the turn.
   */
  it('does not send the repair hunting for a uuid', () => {
    expect(refusal('Tal Omer')).not.toContain('8-4-4-4-12');
  });

  /*
   * A dropped character is the case the original message was written for, and
   * it keeps it: that one IS a copying slip.
   */
  it('still gives the copying advice for a mangled id', () => {
    const said = refusal('b0c683cf-f098-4b-b984-012a577562fc');

    expect(said).toContain('8-4-4-4-12');
    expect(said).not.toContain("relation 'contact'");
  });

  /* The form the refusal recommends has to be one the validator accepts. */
  it('accepts the relation predicate it recommends', () => {
    const plan = write(
      [
        {
          relation: 'contact',
          quantifier: 'any',
          where: [
            { field: 'first_name', op: 'eq', value: 'Tal' },
            { field: 'last_name', op: 'eq', value: 'Omer' },
          ],
        },
      ],
      'complete'
    );
    normalizePlan(plan);

    expect(validatePlan(plan, 'marca mi reserva con Tal Omer como completada')).toEqual([]);
  });
});
