/**
 * The ask table has to mean something at runtime.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THE CONSTRUCTION GUARANTEES, AND WHAT IT DOES NOT
 *
 * Both problem lists are derived from one table, so the soft list and the
 * ask-instead list can no longer disagree about which classes become questions.
 * That was the point, and it holds by construction.
 *
 * It guarantees nothing about whether a prefix actually MATCHES the message its
 * own check pushes, or whether it matches somebody else's. Both failures are
 * silent and both are severe:
 *
 *   a prefix that matches nothing      the class stays fatal, for ever, while
 *                                      every other test still passes
 *   a prefix that matches too much     unrelated structural problems become
 *                                      soft AND askable, and invalid plans ship
 *
 * The second is not hypothetical: most problems in `validatePlan` open with
 * `steps[${index}]:`, and `steps[` heads around forty of them. A prefix of
 * `steps[` would soften the lot. Two of the five classes therefore carry a
 * leading clause added for exactly this reason, and these tests are what stop
 * that decision being quietly undone.
 * ─────────────────────────────────────────────────────────────────────────────
 */

// `resolveTarget` reaches for the service-role client at import time, and this
// file only wants a number off it. No test here goes near a database.
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: { from: () => ({}) } }));

import {
  ASK_CLASSES,
  ASK_CLASS_PREFIXES,
  MAX_OFFERED_VALUES,
  askClassFor,
  askKey,
  type AskClass,
} from '../planner/askDescriptor';
import { MAX_CANDIDATES } from '../mutate/resolveTarget';
import {
  isSoftProblem,
  shouldAskInstead,
  validatePlanWithAsks,
  type GroundingRequest,
} from '../planner/validatePlan';
import type { Plan } from '../planner/Planner';

/**
 * One turn per ask class, each the real shape that produced the real failure.
 *
 * A `request` rather than a message, because two classes read more of the turn
 * than its words: the inherited filter needs the question we asked and the plan
 * behind the last answer, and the per-user vocabulary needs its labels.
 */
const REACHES: Array<{ askClass: AskClass; request: GroundingRequest; plan: Plan }> = [
  {
    askClass: 'unidentified_subject',
    request: { message: 'send them a reminder' },
    plan: {
      steps: [
        { id: 's1', op: 'find', entity: 'contacts', where: [], select: ['id', 'email'] },
        {
          id: 's2',
          op: 'for_each',
          over: 's1',
          entity: 'contacts',
          action: 'send',
          params: { to: { $item: 'email' }, subject: 'Hi', body: 'Hi' },
        },
      ],
      answer: { text: 'Sent to {s1.count}.' },
    },
  },
  {
    askClass: 'unknown_filter_word',
    request: { message: 'show me invoices that are archived' },
    plan: {
      steps: [
        {
          id: 's1',
          op: 'find',
          entity: 'invoices',
          where: [{ field: 'status', op: 'eq', value: 'archived' }],
        },
      ],
      answer: { text: 'Here: {s1.rows}', primary_step: 's1' },
    },
  },
  {
    askClass: 'impossible_filter',
    request: { message: 'show me invoices that are archived' },
    plan: {
      steps: [
        {
          id: 's1',
          op: 'find',
          entity: 'invoices',
          where: ['draft', 'sent', 'paid', 'overdue', 'cancelled', 'refunded', 'partially_refunded'].map(
            (value) => ({ field: 'status', op: 'neq', value })
          ),
        },
      ],
      answer: { text: 'Here: {s1.rows}', primary_step: 's1' },
    },
  },
  {
    askClass: 'inherited_filter',
    request: {
      message: 'yael',
      pendingQuestion: 'Which contact did you mean?',
      previousUtterance: 'find a contact',
      userEnumLabels: { 'crm_pipeline_stages.stage_key': { customer: 'לקוח' } },
      lastPlanSteps: [
        {
          id: 's1',
          op: 'find',
          entity: 'contacts',
          where: [{ field: 'stage', op: 'eq', value: 'customer' }],
        },
      ],
    },
    plan: {
      steps: [
        {
          id: 's1',
          op: 'find',
          entity: 'contacts',
          where: [
            { field: 'first_name', op: 'contains', value: 'yael' },
            { field: 'stage', op: 'eq', value: 'customer' },
          ],
        },
      ],
      answer: { text: 'Here: {s1.rows}', primary_step: 's1' },
    },
  },
  {
    askClass: 'ungrounded_filter_value',
    request: { message: 'what did I earn last month' },
    plan: {
      steps: [
        {
          id: 's1',
          op: 'find',
          entity: 'invoices',
          where: [{ field: 'status', op: 'eq', value: 'paid' }],
        },
      ],
      answer: { text: 'Here: {s1.rows}', primary_step: 's1' },
    },
  },
  {
    askClass: 'dropped_grouping',
    request: { message: 'how much money am I owed in total?' },
    plan: {
      steps: [
        { id: 's1', op: 'compute', entity: 'invoices', agg: { fn: 'sum', field: 'amount' }, where: [] },
      ],
      answer: { text: 'You are owed {s1.value}.', primary_step: 's1' },
    },
  },
  {
    askClass: 'invented_date',
    request: { message: 'what did I invoice in that period?' },
    plan: {
      steps: [
        {
          id: 's1',
          op: 'find',
          entity: 'invoices',
          where: [{ field: 'due_date', op: 'gte', value: { $date: '2026-01-01' } }],
        },
      ],
      answer: { text: 'Here: {s1.rows}', primary_step: 's1' },
    },
  },
  {
    askClass: 'invented_figure',
    request: { message: 'which is my most expensive service?' },
    plan: {
      steps: [
        { id: 's1', op: 'compute', entity: 'services', agg: { fn: 'max', field: 'price' } },
        {
          id: 's2',
          op: 'find',
          entity: 'services',
          where: [{ field: 'price', op: 'eq', value: 0 }],
        },
      ],
      answer: { text: 'It is {s2.rows}.', primary_step: 's2' },
    },
  },
].map((entry) => ({
  ...entry,
  /*
   * `.map` drops the contextual type of the literals above, so `askClass`
   * widens to `string` and no longer satisfies `AskClass`. Narrow it back here;
   * the `it.each(ASK_CLASSES)` below is what actually proves each value is a
   * real class, by failing to find a fixture for one that is missing.
   */
  askClass: entry.askClass as AskClass,
  plan: entry.plan as unknown as Plan,
}));

describe('every declared prefix is reachable', () => {
  it.each(ASK_CLASSES)('a real plan produces an ask of class %s', (askClass) => {
    const fixture = REACHES.find((entry) => entry.askClass === askClass);
    expect(fixture).toBeDefined();

    const { problems, asks } = validatePlanWithAsks(fixture!.plan, fixture!.request);

    expect(asks.map((a) => a.askClass)).toContain(askClass);

    // And the problem it pushed is recognised by BOTH lists, which is the thing
    // that cannot be checked by looking at the table alone.
    const problem = asks.find((a) => a.askClass === askClass)!.problem;
    expect(problems).toContain(problem);
    expect(isSoftProblem(problem)).toBe(true);
    expect(shouldAskInstead(problem)).toBe(true);
    expect(askClassFor(problem)).toBe(askClass);
  });
});

describe('no declared prefix softens a problem that must stay fatal', () => {
  /** Plans that are wrong in ways no question can fix. */
  const FATAL: Array<{ why: string; plan: Plan }> = [
    {
      why: 'an unknown field',
      plan: {
        steps: [
          { id: 's1', op: 'find', entity: 'invoices', where: [{ field: 'nope', op: 'eq', value: 'x' }] },
        ],
        answer: { text: 'Here: {s1.rows}', primary_step: 's1' },
      } as unknown as Plan,
    },
    {
      why: 'an unknown op',
      plan: {
        steps: [{ id: 's1', op: 'summarise', entity: 'invoices' }],
        answer: { text: 'Here: {s1.rows}', primary_step: 's1' },
      } as unknown as Plan,
    },
    {
      why: 'an action the entity does not have',
      plan: {
        steps: [{ id: 's1', op: 'mutate', entity: 'invoices', action: 'teleport', target: { id: 'x' } }],
      } as unknown as Plan,
    },
    {
      why: 'a value outside the enum',
      plan: {
        steps: [
          {
            id: 's1',
            op: 'find',
            entity: 'invoices',
            where: [{ field: 'status', op: 'eq', value: 'archived' }],
          },
        ],
        answer: { text: 'Here: {s1.rows}', primary_step: 's1' },
      } as unknown as Plan,
    },
  ];

  it.each(FATAL)('$why stays fatal', ({ plan }) => {
    const { problems } = validatePlanWithAsks(plan, { message: 'show me archived invoices' });

    // At least one problem, and not all of them soft — otherwise the turn would
    // be allowed to ship or to ask, and neither is right for a plan that cannot
    // run at all.
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.every(isSoftProblem)).toBe(false);
  });

  it('never declares `steps[` or a bare `steps:` fragment as a prefix', () => {
    for (const { prefix } of ASK_CLASS_PREFIXES) {
      expect(prefix.startsWith('steps[')).toBe(false);
      expect(prefix).not.toBe('steps:');
      // A prefix has to be long enough to be about one thing. The shortest real
      // one is 'nobody said who to act on.'
      expect(prefix.length).toBeGreaterThan(12);
    }
  });

  it('declares no prefix that is a prefix of another', () => {
    // Two overlapping prefixes would make `askClassFor` answer by table order
    // rather than by meaning.
    for (const a of ASK_CLASS_PREFIXES) {
      for (const b of ASK_CLASS_PREFIXES) {
        if (a === b) continue;
        expect(a.prefix.startsWith(b.prefix)).toBe(false);
      }
    }
  });
});

describe('the ask key', () => {
  it('is stable across rewordings and specific to the field', () => {
    const base = { askClass: 'ungrounded_filter_value' as const, entity: 'invoices', field: 'status' };

    expect(askKey({ ...base, problem: 'one wording' })).toBe(
      askKey({ ...base, problem: 'a completely different wording' })
    );
    expect(askKey({ ...base, problem: 'x' })).not.toBe(
      askKey({ ...base, field: 'due_date', problem: 'x' })
    );
  });
});

describe('how many values a question may offer', () => {
  it('matches the number of ordinal positions the reply parser understands', () => {
    /*
     * Pinned, not chosen. `PendingChoiceStore` reads a reply like "the third
     * one" against a CLOSED vocabulary of five positions, and its comment says
     * the vocabulary is closed because `MAX_CANDIDATES` is 5. A sixth chip would
     * be unpickable by ordinal, so the two constants have to move together.
     */
    expect(MAX_OFFERED_VALUES).toBe(MAX_CANDIDATES);
  });
});
