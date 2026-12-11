/**
 * A request to DO something must plan the write that does it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Measured on the owner's live account, 2026-12-10, in English, Spanish and
 * Hebrew alike. "cancel my booking with Tal Omer tomorrow" was planned as
 *
 *   [{ "id":"s1", "op":"find", "entity":"contacts",
 *      "where":[…first_name Tal, last_name Omer…], "select":["id"] }]
 *
 * and nothing else. The owner was told "contact: 1" and the booking stayed in
 * the diary. "send Tal Omer a quote for a consult" → "I found 1 contact for Tal
 * Omer." "stop Tal Omer's payment plan" → "I found 2 payment plan for Tal
 * Omer." Eight of the sweep's failures and six more unreported ones share the
 * shape: a subject resolved, and no `mutate` step at all.
 *
 * The signal is the plan's own shape, never a verb: every step is a `find` that
 * PRESENTS NOTHING (an explicit `select` of nothing but catalog `uuid` fields,
 * no `include`) and FEEDS NOTHING (no other step reads it). Such a plan
 * computes nothing, lists nothing readable, and writes nothing.
 *
 * The negatives below are the point of the test. They are the near-misses from
 * the same 564 probes, and each one was passing before this check existed.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { validatePlan } from '@/lib/business-os/bizql/planner/validatePlan';

const fired = (problems: string[]) => problems.some((p) => /this plan has no output/.test(p));

describe('a plan whose every step is a dangling id lookup', () => {
  it('objects to the measured booking cancellation', () => {
    const plan = {
      steps: [
        {
          id: 's1',
          op: 'find',
          entity: 'contacts',
          where: [
            { field: 'first_name', op: 'eq', value: 'Tal' },
            { field: 'last_name', op: 'eq', value: 'Omer' },
          ],
          select: ['id'],
        },
      ],
      answer: { text: '{s1.count}', primary_step: 's1' },
    } as never;

    expect(fired(validatePlan(plan, 'cancel my booking with Tal Omer tomorrow'))).toBe(true);
  });

  it('objects in Spanish and Hebrew, because it reads no language', () => {
    const lookup = (value: string) =>
      ({
        steps: [
          {
            id: 's1',
            op: 'find',
            entity: 'contacts',
            where: [{ field: 'first_name', op: 'eq', value }],
            select: ['id'],
          },
        ],
        answer: { text: 'x {s1.count}' },
      }) as never;

    expect(fired(validatePlan(lookup('Tal'), 'envía a Tal Omer un presupuesto para una consulta'))).toBe(true);
    expect(fired(validatePlan(lookup('טל'), 'עצור את תוכנית התשלומים של טל עומר'))).toBe(true);
  });

  it('objects over a non-contacts entity too — "stop Tal Omer\'s payment plan"', () => {
    const plan = {
      steps: [
        {
          id: 's1',
          op: 'find',
          entity: 'plan_subscriptions',
          where: [
            {
              relation: 'contact',
              quantifier: 'any',
              where: [{ field: 'first_name', op: 'eq', value: 'Tal' }],
            },
          ],
          select: ['id'],
        },
      ],
      answer: { text: 'I found {s1.count}.' },
    } as never;

    expect(fired(validatePlan(plan, "stop Tal Omer's payment plan"))).toBe(true);
  });

  it('counts foreign keys as id columns, because they are read off the catalog', () => {
    const plan = {
      steps: [
        {
          id: 's1',
          op: 'find',
          entity: 'invoices',
          where: [{ field: 'invoice_number', op: 'eq', value: 'INV-00023' }],
          // `contact_id` declares `references`; `transactions.invoice_id` does
          // not, and both are typed uuid. The type is what this reads.
          select: ['id', 'contact_id'],
        },
      ],
      answer: { text: '{s1.count}' },
    } as never;

    expect(fired(validatePlan(plan, 'send invoice INV-00023 to the client'))).toBe(true);
  });

  it('names a repair with all three branches, and offers clarification', () => {
    const plan = {
      steps: [{ id: 's1', op: 'find', entity: 'contacts', select: ['id'], where: [{ field: 'first_name', op: 'eq', value: 'Tal' }] }],
      answer: { text: '{s1.count}' },
    } as never;

    const problem = validatePlan(plan, 'send Tal Omer a quote for a consult').find((p) =>
      /this plan has no output/.test(p)
    )!;

    expect(problem.startsWith('steps[0]:')).toBe(true);
    expect(problem).toMatch(/mutate step/);
    expect(problem).toMatch(/op compute/);
    expect(problem).toMatch(/clarification/);
    // The right action is usually on ANOTHER entity — bookings.cancel for a
    // request that resolved a contact — so the message says so and does not
    // offer the looked-up entity's actions as the answer.
    expect(problem).toMatch(/often not the one looked up here/);
    expect(problem).toMatch(/'contacts' itself declares: /);
  });
});

describe('what it must stay silent about', () => {
  it('says nothing when a compute produces the output — "how many installments do I have?"', () => {
    // Measured, status ok: a compute plus a dangling id-only find. The find is
    // waste, but the plan answers, and a repair round is not worth spending on
    // a plan that is already right.
    const plan = {
      steps: [
        { id: 's1', op: 'compute', entity: 'installments', agg: { fn: 'count', field: 'id' } },
        { id: 's2', op: 'find', entity: 'installments', select: ['id'] },
      ],
      answer: { text: 'You have {s1.value} installments.' },
    } as never;

    expect(fired(validatePlan(plan, 'how many installments do I have?'))).toBe(false);
  });

  it('says nothing when an include carries the readable columns', () => {
    // "muéstrame visitas con el nombre del página" — id-only select, and the
    // page name arrives through the relation.
    const plan = {
      steps: [
        {
          id: 's1',
          op: 'find',
          entity: 'page_views',
          select: ['id'],
          include: [{ relation: 'page', select: ['title'] }],
        },
      ],
      answer: { text: '{s1.rows}' },
    } as never;

    expect(fired(validatePlan(plan, 'muéstrame visitas con el nombre del página'))).toBe(false);
  });

  it('says nothing when a mutate consumes nothing but still writes', () => {
    // "draft a quote for Tal Omer for the eight-week course": two id-only finds
    // AND a mutate. The mutate is the output.
    const plan = {
      steps: [
        { id: 's1', op: 'find', entity: 'contacts', select: ['id'], where: [{ field: 'first_name', op: 'eq', value: 'Tal' }] },
        { id: 's2', op: 'find', entity: 'services', select: ['id'], where: [{ field: 'service_name', op: 'eq', value: 'course' }] },
        {
          id: 's3',
          op: 'mutate',
          entity: 'proposals',
          action: 'create',
          data: {
            contact_id: { $find: { where: [{ field: 'first_name', op: 'eq', value: 'Tal' }] } },
            title: 'Eight-week course',
          },
        },
      ],
      answer: { text: 'Drafting a quote.' },
    } as never;

    expect(fired(validatePlan(plan, 'draft a quote for Tal Omer for the eight-week course'))).toBe(false);
  });

  it('says nothing when a later step reads the lookup', () => {
    const plan = {
      steps: [
        { id: 's1', op: 'find', entity: 'contacts', select: ['id', 'email'], where: [{ field: 'stage', op: 'eq', value: 'inquiry' }] },
        { id: 's2', op: 'find', entity: 'contacts', select: ['id'], where: [{ field: 'stage', op: 'eq', value: 'inquiry' }] },
        {
          id: 's3',
          op: 'for_each',
          over: 's2',
          entity: 'contacts',
          action: 'send',
          params: { to: { $item: 'email' }, subject: 'Hello', body: 'Hello' },
        },
      ],
      answer: { text: 'Emailing {s2.count} people.' },
    } as never;

    expect(fired(validatePlan(plan, 'email everyone who enquired'))).toBe(false);
  });

  it('says nothing when select is omitted, which means the display defaults', () => {
    const plan = {
      steps: [{ id: 's1', op: 'find', entity: 'contacts', where: [{ field: 'first_name', op: 'eq', value: 'Tal' }] }],
      answer: { text: '{s1.rows}' },
    } as never;

    expect(fired(validatePlan(plan, 'show me contacts called Tal'))).toBe(false);
  });

  it('says nothing when one readable column is selected beside the id', () => {
    const plan = {
      steps: [{ id: 's1', op: 'find', entity: 'contacts', select: ['id', 'first_name'], where: [{ field: 'first_name', op: 'eq', value: 'Tal' }] }],
      answer: { text: '{s1.rows}' },
    } as never;

    expect(fired(validatePlan(plan, 'show me contacts called Tal'))).toBe(false);
  });

  it('says nothing to a stored plan being re-validated with no utterance', () => {
    // The saved-plan store, the saved-plan route and the bench all call
    // `validatePlan(plan)` with no message. A plan that was answered once must
    // not start failing on a re-read.
    const plan = {
      steps: [{ id: 's1', op: 'find', entity: 'contacts', select: ['id'], where: [{ field: 'first_name', op: 'eq', value: 'Tal' }] }],
      answer: { text: '{s1.count}' },
    } as never;

    expect(fired(validatePlan(plan))).toBe(false);
  });
});
