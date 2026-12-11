/**
 * Nothing the owner reads may be a note the software wrote to itself.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT WENT OUT BEFORE THIS
 *
 *   "a declared grouping was bypassed."
 *
 * That was the whole message, shown to a business owner as a question, and then
 * stored as the question we were waiting on and fed back into the next prompt.
 * They cannot act on it, and cannot tell whether they are being asked something
 * or told something.
 *
 * EVERY DESCRIPTOR HERE COMES OUT OF THE REAL VALIDATOR. The first version of
 * this guard built descriptors by hand, including a `saidWord` that no check
 * produced — so it certified a sentence the feature could not emit, passed, and
 * the flagship question rendered without the owner's word in it. A guard over
 * synthesised input is a guard over itself.
 *
 * What can be checked mechanically is the Q-6 half of a good question: no step
 * index, no operator, no JSON, no storage key, no mixed script. Whether the
 * sentence is one a person can ANSWER is QA's to read, and the sentences are
 * recorded in the QA report for exactly that reason.
 *
 * A NOTE ON "no field keys". A key cannot be banned by name: the English label
 * for `invoices.status` IS "status", and a question about an invoice's status
 * has to be allowed to say the word. What is banned is the SHAPE of a key —
 * snake_case, a dotted path, an operator standing alone — which no label is.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { describeAsk } from '../render/describeAsk';
import { validatePlanWithAsks, type GroundingRequest } from '../planner/validatePlan';
import { ASK_CLASSES, type AskClass, type AskDescriptor } from '../planner/askDescriptor';
import type { Plan } from '../planner/Planner';

const LANGUAGES = ['en', 'he', 'es'] as const;

/** Real turns, one per class, so the descriptors are the ones production makes. */
const TURNS: Array<{ request: GroundingRequest; plan: Plan }> = [
  {
    request: { message: 'show me invoices that are archived' },
    plan: {
      steps: [
        { id: 's1', op: 'find', entity: 'invoices', where: [{ field: 'status', op: 'eq', value: 'archived' }] },
      ],
      answer: { text: 'Here: {s1.rows}', primary_step: 's1' },
    },
  },
  {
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
    request: { message: 'what did I earn last month' },
    plan: {
      steps: [
        { id: 's1', op: 'find', entity: 'invoices', where: [{ field: 'status', op: 'eq', value: 'paid' }] },
      ],
      answer: { text: 'Here: {s1.rows}', primary_step: 's1' },
    },
  },
  {
    request: {
      message: 'yael',
      pendingQuestion: 'Which contact did you mean?',
      userEnumLabels: { 'crm_pipeline_stages.stage_key': { customer: 'לקוח' } },
      lastPlanSteps: [
        { id: 's1', op: 'find', entity: 'contacts', where: [{ field: 'stage', op: 'eq', value: 'customer' }] },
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
    request: { message: 'how much money am I owed in total?' },
    plan: {
      steps: [
        { id: 's1', op: 'compute', entity: 'invoices', agg: { fn: 'sum', field: 'amount' }, where: [] },
      ],
      answer: { text: 'You are owed {s1.value}.', primary_step: 's1' },
    },
  },
  {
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
    request: { message: 'which is my most expensive service?' },
    plan: {
      steps: [
        { id: 's1', op: 'compute', entity: 'services', agg: { fn: 'max', field: 'price' } },
        { id: 's2', op: 'find', entity: 'services', where: [{ field: 'price', op: 'eq', value: 0 }] },
      ],
      answer: { text: 'It is {s2.rows}.', primary_step: 's2' },
    },
  },
  {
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
].map((turn) => ({ ...turn, plan: turn.plan as unknown as Plan }));

/** Every descriptor the real checks produce over those turns, one per class. */
const PRODUCED = new Map<AskClass, AskDescriptor>();

for (const { request, plan } of TURNS) {
  for (const descriptor of validatePlanWithAsks(plan, request).asks) {
    if (!PRODUCED.has(descriptor.askClass)) PRODUCED.set(descriptor.askClass, descriptor);
  }
}

const SENTENCES = [...PRODUCED.entries()].flatMap(([askClass, descriptor]) =>
  LANGUAGES.flatMap((language) =>
    [false, true].map((exhausted) => ({
      askClass,
      language,
      exhausted,
      question: describeAsk({ descriptor, exhausted }, { language }).question,
    }))
  )
);

describe('the guard is testing production output', () => {
  it('produced a descriptor for every ask class from a real turn', () => {
    // If a class drops out of this map the sweep below silently stops covering
    // it, which is how the first version of this guard came to certify a
    // sentence production that did not exist.
    expect([...PRODUCED.keys()].sort()).toEqual([...ASK_CLASSES].sort());
  });

  it('fills the owner own word on the flagship class, which is what the question needs', () => {
    const flagship = PRODUCED.get('unknown_filter_word');

    expect(flagship?.saidWord).toBe('archived');
    expect(describeAsk({ descriptor: flagship!, exhausted: false }, { language: 'en' }).question)
      .toContain('archived');
  });
});

describe('no clarification leaks validator vocabulary', () => {
  it.each(SENTENCES)(
    '$askClass in $language (exhausted: $exhausted) reads as a sentence',
    ({ question }) => {
      expect(question.trim().length).toBeGreaterThan(8);

      // Step indexes, grammar names and JSON. Quotation marks are allowed and
      // wanted: quoting the owner's OWN word back to them is how the question
      // names what could not be resolved.
      expect(question).not.toMatch(/steps\[/);
      expect(question).not.toMatch(/BizQL/i);
      expect(question).not.toMatch(/[{}[\]]/);
      expect(question).not.toMatch(/\$semantic|\$date|\$item/);

      // A storage key's shape: snake_case or a dotted path.
      expect(question).not.toMatch(/[a-z]+_[a-z]+/);
      expect(question).not.toMatch(/[a-z]+\.[a-z_]+/);

      // An operator standing on its own.
      for (const op of ['eq', 'neq', 'gte', 'lte', 'is_null', 'is_not_null', 'not_in']) {
        expect(question).not.toMatch(new RegExp(`(^|\\s)${op}(\\s|$)`));
      }
    }
  );

  it('never mixes OUR Latin vocabulary into a Hebrew question', () => {
    /*
     * The quoted word is exempt, and the exemption is the rule rather than a
     * concession: what Q-2 forbids is a Hebrew question with one of OUR English
     * labels inside it, because the owner cannot tell whether that word is
     * theirs or ours. A word THEY typed is theirs by definition — a Hebrew
     * speaker may well type "archived" — and quoting it back is the whole of
     * naming what could not be resolved.
     *
     * So the test reads everything outside the quotation marks, which is the
     * part this file composes.
     */
    const hebrew = SENTENCES.filter((s) => s.language === 'he');

    expect(hebrew.length).toBeGreaterThan(0);
    for (const { question } of hebrew) {
      expect(question.replace(/"[^"]*"/g, '')).not.toMatch(/[A-Za-z]/);
    }
  });

  it('offers no values a Hebrew reader would have to read in English', () => {
    /*
     * `invoices.status` has seven values, so it is over the offering threshold
     * and asks without listing — which is also what the flagship case needs.
     * `bookings.status` has four, all labelled in all three languages.
     */
    const offered = describeAsk(
      {
        descriptor: {
          askClass: 'unknown_filter_word',
          entity: 'bookings',
          field: 'status',
          saidWord: 'archived',
          problem: 'x',
        },
        exhausted: false,
      },
      { language: 'he' }
    );

    expect(offered.options.length).toBeGreaterThan(0);
    for (const option of offered.options) {
      expect(option.label).not.toMatch(/[A-Za-z]/);
      expect(option.label).not.toMatch(/_/);
    }

    const tooMany = describeAsk(
      { descriptor: PRODUCED.get('unknown_filter_word')!, exhausted: false },
      { language: 'he' }
    );

    expect(tooMany.options).toHaveLength(0);
  });

  it('says only what is true on the dead end, and offers nothing', () => {
    /*
     * One dead-end sentence serves every class, so it must not name the thing
     * that went wrong: "I am still not sure which bookings you mean" was a
     * non-sequitur for an unresolved DATE, and its Hebrew carried a masculine
     * pronoun against a feminine plural noun.
     */
    const dead = describeAsk(
      { descriptor: PRODUCED.get('invented_date')!, exhausted: true },
      { language: 'en' }
    );

    expect(dead.options).toHaveLength(0);
    expect(dead.question).toMatch(/page/i);
    expect(dead.question).not.toMatch(/which/i);
    // Names the page, never a route or a URL: a link is a later slice, and this
    // sentence is what it replaces.
    expect(dead.question).not.toMatch(/\//);
  });
});
