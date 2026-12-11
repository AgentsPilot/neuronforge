/**
 * "Which X has the most Y" — three defects, none of them a missing relation.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MEASURED 2026-12-10, re-running a 528-probe sweep. Eight probes of this shape
 * failed and two more PASSED while answering "ID: —". The reported cause was
 * that the catalog does not declare the relations these questions travel.
 *
 * It does. `bizql-coverage.ts` prints "RELATIONS — 57 declared / every foreign
 * key between declared entities is reachable", and the grouped-ranking plan
 * validates with ZERO problems for every failing pair — `tasks`/`contact`,
 * `installments`/`invoice`, `refunds`/`transaction`, `page_views`/`page`,
 * `link_clicks`/`link`, `plans`/`service`, `bookings`/`payment_plan`,
 * `refund_requests`/`contact`, `abandoned_bookings`/`service`. The shape was
 * legal all along, which is what the first block below pins so the premise
 * cannot be re-adopted.
 *
 * What was actually wrong, and is fixed here:
 *
 *   THE FOREIGN KEY IN `group_by`. The validator refused `group_by:
 *   'payment_plan_id'` while computing the relation `payment_plan` in order to
 *   name it, and its own comment said "the fix is mechanical". Both repair
 *   rounds declined to follow the advice, in English and in Hebrew. A foreign
 *   key and the single relation over it bucket the same rows — only the LABEL
 *   differs — so it is now rewritten rather than argued with.
 *
 *   THE "—" BUCKET WINNING. "which contact has the most invoices?" planned the
 *   right shape without `contact_id is_not_null`, so the one bucket holding
 *   every invoice with no contact took first place and the owner was told their
 *   most invoiced client is nobody. The prompt has warned about this in those
 *   words since the ranking rule was written. Done, not asked — and only where
 *   the plan names ONE winner, because a breakdown needs its orphans.
 *
 *   THE FALLBACK DISCARDING ITS GROUPS. A grouped compute carries `value: null`
 *   because the numbers live in `groups`, so every one of them fell into the
 *   "nothing to reduce" branch and rendered the AGGREGATE FIELD'S label against
 *   a dash. "ID: —" is `invoices.id`'s label and an absent value, for a result
 *   that had both the names and the counts in hand.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { normalizePlan, validatePlan } from '@/lib/business-os/bizql/planner/validatePlan';
import { renderAnswer } from '@/lib/business-os/bizql/render/AnswerRenderer';

/** The one grouped step the ranking rule prescribes. */
const ranking = (
  entity: string,
  groupBy: string,
  extra: Record<string, unknown> = {}
): unknown => ({
  steps: [
    {
      id: 's1',
      op: 'compute',
      entity,
      agg: { fn: 'count', field: 'id' },
      group_by: groupBy,
      order_by: [{ field: 'total', dir: 'desc' }],
      limit: 1,
      ...extra,
    },
  ],
  answer: { text: 'The winner is {s1.first.key} with {s1.first.value}.', primary_step: 's1' },
});

const stepOf = (plan: unknown) =>
  (plan as { steps: Array<Record<string, unknown>> }).steps[0];

describe('the relations these questions travel are declared', () => {
  /*
   * Every pair the sweep reported as "no path", plus the three that passed, so
   * a regression in either direction shows up here rather than in a sweep.
   */
  const pairs: Array<[string, string]> = [
    ['bookings', 'contact'],
    ['invoices', 'contact'],
    ['refund_requests', 'contact'],
    ['tasks', 'contact'],
    ['installments', 'invoice'],
    ['refunds', 'transaction'],
    ['page_views', 'page'],
    ['link_clicks', 'link'],
    ['plans', 'service'],
    ['bookings', 'payment_plan'],
    ['abandoned_bookings', 'service'],
  ];

  it.each(pairs)('count(%s) grouped by %s is a legal plan', (entity, relation) => {
    const plan = ranking(entity, relation);
    normalizePlan(plan as never);

    expect(validatePlan(plan as never, `which ${relation} has the most ${entity}?`)).toEqual([]);
  });
});

describe('a foreign key in group_by means its relation', () => {
  it('rewrites the column the repair rounds would not correct', () => {
    const plan = ranking('bookings', 'payment_plan_id');
    normalizePlan(plan as never);

    expect(stepOf(plan).group_by).toBe('payment_plan');
    expect(validatePlan(plan as never, 'which payment plan has the most bookings?')).toEqual([]);
  });

  it('leaves a relation already named alone', () => {
    const plan = ranking('bookings', 'payment_plan');
    normalizePlan(plan as never);

    expect(stepOf(plan).group_by).toBe('payment_plan');
  });

  it('leaves a non-id field alone', () => {
    const plan = ranking('bookings', 'status');
    normalizePlan(plan as never);

    expect(stepOf(plan).group_by).toBe('status');
  });

  it('leaves a date bucket alone', () => {
    const plan = ranking('bookings', 'start_time:month');
    normalizePlan(plan as never);

    expect(stepOf(plan).group_by).toBe('start_time:month');
  });

  it('leaves a relation path alone', () => {
    const plan = ranking('bookings', 'contact.first_name');
    normalizePlan(plan as never);

    expect(stepOf(plan).group_by).toBe('contact.first_name');
  });
});

describe('a ranking cannot be won by nothing', () => {
  const whereOf = (plan: unknown) =>
    (stepOf(plan).where ?? []) as Array<Record<string, unknown>>;

  it('excludes the rows that have no such thing, when limit names one winner', () => {
    const plan = ranking('invoices', 'contact');
    normalizePlan(plan as never);

    expect(whereOf(plan)).toEqual([{ field: 'contact_id', op: 'is_not_null' }]);
  });

  it('excludes them when the sentence names one winner and there is no limit', () => {
    const plan = ranking('abandoned_bookings', 'service');
    delete stepOf(plan).limit;
    normalizePlan(plan as never);

    expect(whereOf(plan)).toEqual([{ field: 'service_id', op: 'is_not_null' }]);
  });

  /*
   * THE NEGATIVE THAT MATTERS. "Invoices by contact" is a breakdown, and there
   * the unassigned pile is something the owner needs to see. Silently dropping
   * it would make a total disagree with the list that summarises it.
   */
  it('leaves a breakdown with no winner untouched', () => {
    const plan = {
      steps: [
        {
          id: 's1',
          op: 'compute',
          entity: 'invoices',
          agg: { fn: 'count', field: 'id' },
          group_by: 'contact',
        },
      ],
      answer: { text: 'Here they are: {s1.groups}.', primary_step: 's1' },
    };
    normalizePlan(plan as never);

    expect(stepOf(plan).where).toBeUndefined();
  });

  it('leaves a ranking alone when the planner already said is_not_null', () => {
    const plan = ranking('invoices', 'contact', {
      where: [{ field: 'contact_id', op: 'is_not_null' }],
    });
    normalizePlan(plan as never);

    expect(whereOf(plan)).toEqual([{ field: 'contact_id', op: 'is_not_null' }]);
  });

  /*
   * An owner who asked about a SUBSET of the link meant the subset. Replacing a
   * narrower predicate with `is_not_null` would widen the question.
   */
  it('leaves a ranking alone when the planner filtered that link itself', () => {
    const plan = ranking('invoices', 'contact', {
      where: [{ field: 'contact_id', op: 'eq', value: 'a9e3f8b0-0000-4000-8000-000000000000' }],
    });
    normalizePlan(plan as never);

    expect(whereOf(plan)).toEqual([
      { field: 'contact_id', op: 'eq', value: 'a9e3f8b0-0000-4000-8000-000000000000' },
    ]);
  });

  it('leaves the planner\'s other filters in place and adds to them', () => {
    const plan = ranking('invoices', 'contact', {
      where: [{ field: 'status', op: 'eq', value: 'paid' }],
    });
    normalizePlan(plan as never);

    expect(whereOf(plan)).toEqual([
      { field: 'status', op: 'eq', value: 'paid' },
      { field: 'contact_id', op: 'is_not_null' },
    ]);
  });

  it('leaves a grouping that is not a relation alone', () => {
    const plan = ranking('invoices', 'status');
    normalizePlan(plan as never);

    expect(stepOf(plan).where).toBeUndefined();
  });

  it('leaves a find alone', () => {
    const plan = {
      steps: [
        { id: 's1', op: 'find', entity: 'invoices', order_by: [{ field: 'amount', dir: 'desc' }], limit: 1 },
      ],
      answer: { text: 'Your biggest is {s1.first.invoice_number}.', primary_step: 's1' },
    };
    normalizePlan(plan as never);

    expect(stepOf(plan).where).toBeUndefined();
  });
});

describe('a grouped aggregate with no sentence says its groups', () => {
  const groupedResult = (groups: Array<{ key: string; value: number }>) =>
    ({
      op: 'compute',
      entity: 'invoices',
      agg: { fn: 'count', field: 'id' },
      value: null,
      groups,
      approximate: false,
    }) as never;

  it('names the top groups instead of the aggregate field and a dash', () => {
    const rendered = renderAnswer(
      undefined,
      [{ id: 's1' }],
      [groupedResult([
        { key: 'Tal Omer', value: 16 },
        { key: 'Dana Levi', value: 4 },
      ])],
      { language: 'en' }
    );

    expect(rendered.text).toBe('Tal Omer: 16, Dana Levi: 4');
    expect(rendered.text).not.toContain('—');
  });

  /* The exact string two probes were scored a PASS on. */
  it('no longer renders "ID: —" for a grouping it has the groups for', () => {
    const rendered = renderAnswer(
      undefined,
      [{ id: 's1' }],
      [groupedResult([{ key: '—', value: 21 }, { key: 'Tal Omer', value: 16 }])],
      { language: 'en' }
    );

    expect(rendered.text).not.toBe('ID: —');
  });

  it('caps a long tail rather than reading it out', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ key: `C${i}`, value: 12 - i }));
    const rendered = renderAnswer(undefined, [{ id: 's1' }], [groupedResult(many)], {
      language: 'en',
    });

    expect(rendered.text).toBe('C0: 12, C1: 11, C2: 10');
  });

  /* The branch this one was stealing from has to keep working. */
  it('still says plainly when there was nothing to reduce', () => {
    const nothing = {
      op: 'compute',
      entity: 'invoices',
      agg: { fn: 'sum', field: 'amount' },
      value: null,
      approximate: false,
    } as never;

    expect(renderAnswer(undefined, [{ id: 's1' }], [nothing], { language: 'en' }).text).toBe(
      'amount: —'
    );
  });

  it('keeps the sentence when the planner wrote one', () => {
    const rendered = renderAnswer(
      'The contact with the most invoices is {s1.first.key}.',
      [{ id: 's1' }],
      [groupedResult([{ key: 'Tal Omer', value: 16 }])],
      { language: 'en' }
    );

    expect(rendered.text).toBe('The contact with the most invoices is Tal Omer.');
  });
});
