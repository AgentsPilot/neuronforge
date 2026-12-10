/**
 * A word the business does not have is a question. A word it has is not.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE MEASURED FAILURE, AND THE PREMISE THAT HAD TO BE REPLACED TO CATCH IT
 *
 * "show me invoices that are archived", measured against the real planner on
 * 2026-12-09. There is no `archived` status. Attempt 0 wrote
 * `status eq "archived"` and was refused with the list of legal values; attempt
 * 1 did not pick one of them and did not use the declared term either:
 *
 *   status neq draft, neq sent, neq paid, neq overdue, neq cancelled,
 *   neq refunded, neq partially_refunded
 *   answer: "You have {s1.count} archived invoices."
 *
 * Schema-valid, matches nothing, and the owner concludes their archive is empty.
 *
 * The first attempt at catching it asked whether the owner's sentence named any
 * of the field's declared vocabulary. Two independent reviews measured that
 * premise and it was wrong in both directions:
 *
 *   it fired on "what did I earn last month" + `status eq paid`, on "show me my
 *     bookings next week" + `status neq cancelled`, on "המשימות הפתוחות שלי" +
 *     `status neq completed`, and on four more ordinary CORRECT plans, because
 *     owners express a status through a verb or an implicature and the catalog
 *     deliberately publishes no synonyms;
 *   and its repair message's only satisfiable move was to DROP the filter,
 *     which silences every check and ships the unfiltered sum — the brief's own
 *     §1.2 failure, reached by instruction.
 *
 * So the trigger is now the model's own first attempt: it transcribes the
 * owner's word into the filter, the schema refuses it, and that refusal names
 * the word, the entity and the field. These tests pin both halves — that it
 * fires on the flagship, and that it stays silent on every sentence the old
 * premise interrogated.
 *
 * No network and no mocks: `validatePlan` is pure and synchronous.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { validatePlanWithAsks } from '../planner/validatePlan';
import type { Plan } from '../planner/Planner';

const find = (where: unknown[], entity = 'invoices'): Plan =>
  ({
    steps: [{ id: 's1', op: 'find', entity, where }],
    answer: { text: 'Here they are: {s1.rows}', primary_step: 's1' },
  }) as unknown as Plan;

const status = (value: unknown, op = 'eq') => [{ field: 'status', op, value }];

const unknownWord = (problems: string[]) =>
  problems.filter((p) => p.startsWith('the request named a word this field does not have.'));
const cannotMatch = (problems: string[]) =>
  problems.filter((p) => p.startsWith('this filter can never match.'));
const inherited = (problems: string[]) =>
  problems.filter((p) => p.startsWith('a filter was carried over that nothing restated.'));

const ask = (message: string, plan: Plan) => validatePlanWithAsks(plan, { message });

describe('the owner used a word this field does not have', () => {
  it('asks, and carries their word, on the flagship sentence', () => {
    const { problems, asks } = ask('show me invoices that are archived', find(status('archived')));

    expect(unknownWord(problems)).toHaveLength(1);

    const raised = asks.find((a) => a.askClass === 'unknown_filter_word');
    expect(raised).toBeDefined();
    expect(raised!.entity).toBe('invoices');
    expect(raised!.field).toBe('status');
    // The whole point of this trigger: the question can quote them.
    expect(raised!.saidWord).toBe('archived');
  });

  it('still catches the repaired shape, which is what actually shipped', () => {
    const everyValue = [
      'draft',
      'sent',
      'paid',
      'overdue',
      'cancelled',
      'refunded',
      'partially_refunded',
    ].map((value) => ({ field: 'status', op: 'neq', value }));

    const { problems, asks } = ask('show me invoices that are archived', find(everyValue));

    expect(cannotMatch(problems)).toHaveLength(1);
    expect(asks.some((a) => a.askClass === 'impossible_filter')).toBe(true);
  });

  it('reports the impossible filter with no message at all, because it is a fact about the plan', () => {
    const everyValue = ['confirmed', 'cancelled', 'completed', 'no_show'].map((value) => ({
      field: 'status',
      op: 'neq',
      value,
    }));

    expect(cannotMatch(validatePlanWithAsks(find(everyValue, 'bookings')).problems)).toHaveLength(1);
  });

  it('does not read an OR group as an impossible filter', () => {
    /*
     * `flattenWhere` discards the connective, so reading its output here would
     * call `neq` over every value contradictory under OR as well — where it
     * matches everything instead of nothing. This check reads the top-level
     * conjunction only, and it runs for the saved-plan callers too, which refuse
     * a plan on any problem at all.
     */
    const asOr = [
      {
        or: ['confirmed', 'cancelled', 'completed', 'no_show'].map((value) => ({
          field: 'status',
          op: 'neq',
          value,
        })),
      },
    ];

    expect(cannotMatch(validatePlanWithAsks(find(asOr, 'bookings')).problems)).toHaveLength(0);
  });

  it('leaves a value the model invented from nowhere to the repair loop', () => {
    // The owner never said "pending", so there is no word of theirs to quote and
    // the loop can fix it. Still refused as an invalid value, as it always was.
    const { problems, asks } = ask('show me invoices', find(status('pending')));

    expect(unknownWord(problems)).toHaveLength(0);
    expect(asks.some((a) => a.askClass === 'unknown_filter_word')).toBe(false);
    expect(problems.some((p) => /is not a valid value/.test(p))).toBe(true);
  });

  it('leaves a declared term written as a plain string to the check that says so', () => {
    // `unpaid` IS a term on this field, and the repair is to write
    // {"$semantic":"unpaid"}. A different mistake with a different fix.
    const { problems } = ask('which invoices are unpaid?', find(status('unpaid')));

    expect(unknownWord(problems)).toHaveLength(0);
    expect(problems.some((p) => /is a semantic term, not a stored value/.test(p))).toBe(true);
  });

  it('says nothing about a per-user vocabulary, whose values it cannot know', () => {
    // `contacts.stage` draws its values from the business's own pipeline table,
    // so what it does and does not have is not knowable here.
    const plan = find([{ field: 'stage', op: 'eq', value: 'vip' }], 'contacts');

    expect(unknownWord(validatePlanWithAsks(plan, { message: 'show me my vip contacts' }).problems))
      .toHaveLength(0);
  });
});

describe('ordinary correct plans are left alone', () => {
  /*
   * THE SEVEN MEASURED FALSE ASKS. Every one of these plans is right, and every
   * one of them was interrogated by the premise this replaced. They are the
   * regression test for the premise, not for the implementation.
   */
  const CORRECT: Array<{ message: string; where: unknown[]; entity: string; why: string }> = [
    {
      message: 'what did I earn last month',
      where: status('paid'),
      entity: 'invoices',
      why: 'the status is implied by the verb',
    },
    {
      message: 'show me settled invoices',
      where: status('paid'),
      entity: 'invoices',
      why: 'a synonym the catalog deliberately does not declare',
    },
    {
      message: 'show me the late invoices',
      where: status('overdue'),
      entity: 'invoices',
      why: 'another undeclared synonym the model resolves correctly',
    },
    {
      message: 'which invoices are still open?',
      where: status('sent'),
      entity: 'invoices',
      why: 'an adjectival phrasing of a term',
    },
    {
      message: 'any invoices past their due date?',
      where: status('paid', 'neq'),
      entity: 'invoices',
      why: 'THE recorded incident sentence, quoted twice in this file',
    },
    {
      message: 'show me my bookings next week',
      where: status('cancelled', 'neq'),
      entity: 'bookings',
      why: 'excluding dead rows is the obviously correct default',
    },
    {
      message: 'הצג לי חשבוניות שטרם שולמו',
      where: status('sent'),
      entity: 'invoices',
      why: 'Hebrew, and the status is named by a negated verb',
    },
  ];

  it.each(CORRECT)('$message raises none of the new classes ($why)', ({ message, where, entity }) => {
    const { problems, asks } = validatePlanWithAsks(find(where, entity), { message });

    expect(unknownWord(problems)).toHaveLength(0);
    expect(cannotMatch(problems)).toHaveLength(0);
    expect(inherited(problems)).toHaveLength(0);

    for (const askClass of ['unknown_filter_word', 'impossible_filter', 'inherited_filter']) {
      expect(asks.map((a) => a.askClass)).not.toContain(askClass);
    }
  });

  it('records what the PRE-EXISTING bypass check still does to four of them', () => {
    /*
     * MEASURED HERE, because it changes how the false-ask figure must be read.
     *
     * `validateSemanticTermNotBypassed` predates this cycle. It fires when a
     * field that declares semantic terms is filtered to a stored value the
     * request never mentions, it is SOFT, and it was already the single member
     * of the ask-instead list — so it has been asking, in validator jargon, for
     * as long as it has existed. It is not this cycle's check, and SA's Q-C
     * ruling kept it unchanged with a sentence rather than a rewrite.
     *
     * So four of the seven sentences the reviews measured as false asks are
     * still questioned, by that check, on the 8 fields that declare terms. What
     * this cycle changed for them is the words the owner reads, not whether they
     * are asked. The rebuilt trigger removes the NEW source of those asks and
     * cannot remove the old one, and the figure QA produces will be dominated by
     * this check rather than by anything written this round.
     */
    const stillAsks = CORRECT.filter(({ message, where, entity }) =>
      validatePlanWithAsks(find(where, entity), { message }).asks.some(
        (a) => a.askClass === 'ungrounded_filter_value'
      )
    ).map(({ message }) => message);

    expect(stillAsks).toEqual([
      'what did I earn last month',
      'show me settled invoices',
      'show me the late invoices',
      'which invoices are still open?',
      'הצג לי חשבוניות שטרם שולמו',
    ]);
  });

  it('keeps the recorded incident sentence silent, in its original wording', () => {
    /*
     * "any invoices past their due date?" planned as `status neq "paid"`.
     *
     * This file records, twice, that making that comparison HARD refused the
     * plan three times and killed the turn, and that a narrower operator rule
     * fixed it. An earlier version of this cycle made it ask instead — not
     * fatal, so the incident's lesson was not broken, but it was a behaviour
     * change on the one sentence the comments are about, and the test over it
     * had been reworded so nobody could see it.
     *
     * Pinned here in the ORIGINAL wording. The rebuilt trigger has no opinion
     * about it, which is the right answer: the model resolved "past their due
     * date" correctly and nothing was guessed.
     */
    const { problems } = ask('any invoices past their due date?', find(status('paid', 'neq')));

    expect(unknownWord(problems)).toHaveLength(0);
    expect(inherited(problems)).toHaveLength(0);
    expect(problems.filter((p) => /grounds this filter|does not have/.test(p))).toHaveLength(0);
  });
});

describe('a filter carried over that nothing restated', () => {
  const lastPlan = [
    {
      id: 's1',
      op: 'find',
      entity: 'contacts',
      where: [
        { field: 'first_name', op: 'contains', value: 'Yael' },
        { field: 'stage', op: 'eq', value: 'customer' },
      ],
    },
  ];

  const labels = { 'crm_pipeline_stages.stage_key': { customer: 'לקוח' } };

  const turnThree = find(
    [
      { field: 'first_name', op: 'contains', value: 'yael' },
      { field: 'stage', op: 'eq', value: 'customer' },
    ],
    'contacts'
  );

  it('asks about the inherited filter when the reply names its own subject', () => {
    /*
     * REPORTED. "do I have a customer named Yael?" correctly filtered the stage.
     * The next search, which said nothing about customers, inherited it and
     * reported a confident zero.
     */
    const { problems, asks } = validatePlanWithAsks(turnThree, {
      message: 'yael',
      pendingQuestion: 'Which contact did you mean?',
      previousUtterance: 'find a contact',
      lastPlanSteps: lastPlan,
      userEnumLabels: labels,
    });

    expect(inherited(problems)).toHaveLength(1);
    expect(asks.some((a) => a.askClass === 'inherited_filter')).toBe(true);
  });

  it('says nothing when no question of ours was outstanding', () => {
    // "and this month?" after "what did I earn last month" must keep the status
    // filter. Inheritance is usually right, which is why the question we asked
    // is part of the signal.
    const { problems } = validatePlanWithAsks(turnThree, {
      message: 'yael',
      previousUtterance: 'find a contact',
      lastPlanSteps: lastPlan,
      userEnumLabels: labels,
    });

    expect(inherited(problems)).toHaveLength(0);
  });

  it('says nothing when the reply restates the filter in the owner own words', () => {
    const { problems } = validatePlanWithAsks(turnThree, {
      message: 'yael, the לקוח one',
      pendingQuestion: 'Which contact did you mean?',
      lastPlanSteps: lastPlan,
      userEnumLabels: labels,
    });

    expect(inherited(problems)).toHaveLength(0);
  });

  it('says nothing when the reply brought no subject of its own', () => {
    // "those ones again" is a legitimate request to keep the previous filter.
    const plan = find([{ field: 'stage', op: 'eq', value: 'customer' }], 'contacts');

    const { problems } = validatePlanWithAsks(plan, {
      message: 'show me those again',
      pendingQuestion: 'Which contact did you mean?',
      lastPlanSteps: lastPlan,
      userEnumLabels: labels,
    });

    expect(inherited(problems)).toHaveLength(0);
  });

  it('skips a per-user vocabulary that was not loaded, rather than asking about it', () => {
    /*
     * `loadUserEnumLabels` returns `{}` on any failure by design, and this check
     * fires on the ABSENCE of grounding — so without the labels one transient
     * read error would interrogate the owner about their own pipeline.
     */
    const { problems } = validatePlanWithAsks(turnThree, {
      message: 'yael',
      pendingQuestion: 'Which contact did you mean?',
      lastPlanSteps: lastPlan,
    });

    expect(inherited(problems)).toHaveLength(0);
  });
});

describe('the decision needs no model and no network', () => {
  it('reaches a verdict with no provider, no database and no clock', () => {
    const { problems, asks } = ask('show me invoices that are archived', find(status('archived')));

    expect(unknownWord(problems)).toHaveLength(1);
    expect(asks.some((a) => a.saidWord === 'archived')).toBe(true);
  });
});
