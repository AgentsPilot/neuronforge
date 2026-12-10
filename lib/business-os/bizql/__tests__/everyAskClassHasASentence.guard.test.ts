/**
 * A problem class with no sentence must not be able to ship.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The gap has to be visible to US, never to the owner. A class added without a
 * question would otherwise reach a business as the fallback, and the fallback is
 * the only thing standing between them and the software's internal note.
 *
 * Two halves, and the second is the one that would have been missed:
 *
 *   1. every ask class has a sentence in every language we speak;
 *   2. no field in the catalog can be OFFERED without being labelled in the
 *      language it is offered in. 33 fields declare values and 21 of them carry
 *      labels; offering any of the other 12 would print English storage tokens
 *      inside a Hebrew sentence, which is exactly what Q-2 forbids.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { CATALOG } from '@/lib/business-os/catalog';
import { describeAsk, offerableValues } from '../render/describeAsk';
import { validatePlanWithAsks } from '../planner/validatePlan';
import { ASK_CLASSES, MAX_OFFERED_VALUES, type AskClass } from '../planner/askDescriptor';
import type { Plan } from '../planner/Planner';

const LANGUAGES = ['en', 'he', 'es'] as const;

const FALLBACK = [
  'I am not sure I understood that. Can you say it another way?',
  'לא בטוח שהבנתי. אפשר לנסח את זה אחרת?',
  'No estoy seguro de haberlo entendido. ¿Puedes decirlo de otra forma?',
];

describe('every ask class has an owner-facing question', () => {
  const cases = ASK_CLASSES.flatMap((askClass) =>
    LANGUAGES.map((language) => ({ askClass, language }))
  );

  it.each(cases)('$askClass has one in $language', ({ askClass, language }) => {
    const { question } = describeAsk(
      {
        descriptor: {
          askClass: askClass as AskClass,
          entity: 'invoices',
          field: 'status',
          saidWord: 'archived',
          problem: 'a problem string nobody should ever read',
        },
        exhausted: false,
      },
      { language }
    );

    expect(question.length).toBeGreaterThan(8);
    // Not the fallback: a class reaching that is the gap this test exists for.
    expect(FALLBACK).not.toContain(question);
    // And never the problem string, not even appended to the sentence.
    expect(question).not.toContain('a problem string nobody should ever read');
  });
});

describe('no enum can be offered unlabelled', () => {
  /** Every field in the catalog that declares a fixed set of values. */
  const fields = Object.entries(CATALOG.entities).flatMap(([entityKey, entity]) =>
    Object.entries(entity.fields)
      .filter(([, field]) => (field.enumValues?.length ?? 0) > 0)
      .map(([fieldKey, field]) => ({ entityKey, fieldKey, field }))
  );

  it('finds the enum fields it is meant to be checking', () => {
    // If this number collapses, the test below is passing vacuously.
    expect(fields.length).toBeGreaterThan(20);
  });

  it.each(LANGUAGES)('every value offered in %s carries a label in %s', (language) => {
    for (const { entityKey, fieldKey, field } of fields) {
      const offered = offerableValues(field, language);

      // Offering is optional; offering something unlabelled is not.
      for (const value of offered) {
        const label = (field.enumLabels?.[value] ?? {}) as Record<string, string>;
        expect(label[language]).toBeTruthy();
      }

      expect(offered.length).toBeLessThanOrEqual(MAX_OFFERED_VALUES);

      // And the rendered chip must not fall back to another language's word.
      if (offered.length > 0 && language === 'he') {
        const rendered = describeAsk(
          {
            descriptor: {
              askClass: 'ungrounded_filter_value',
              entity: entityKey,
              field: fieldKey,
              problem: 'x',
            },
            exhausted: false,
          },
          { language }
        );

        for (const option of rendered.options) {
          expect(option.label).not.toMatch(/[A-Za-z]/);
        }
      }
    }
  });

  it('offers nothing for a field whose values carry no labels at all', () => {
    // The twelve: the eight currency lists, the subscription status and the
    // three insight enums. A Hebrew owner must not be shown "past_due".
    const subscriptions = CATALOG.entities.plan_subscriptions?.fields.status;
    if (subscriptions) expect(offerableValues(subscriptions, 'he')).toHaveLength(0);

    const severity = CATALOG.entities.insights?.fields.severity;
    if (severity) expect(offerableValues(severity, 'he')).toHaveLength(0);
  });

  it('offers nothing for a per-user vocabulary that was not loaded', () => {
    const stage = CATALOG.entities.contacts.fields.stage;

    expect(offerableValues(stage, 'he')).toHaveLength(0);
    expect(
      offerableValues(stage, 'he', {
        'crm_pipeline_stages.stage_key': { family_enrolled: 'לקוח', lost: 'אבוד' },
      })
    ).toEqual(['family_enrolled', 'lost']);
  });
});

/**
 * THE INVERSE ASSERTION, which is the one that would have caught Hebrew.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Every guard in this cycle tested that a question is well formed. None tested
 * that a question is NOT asked when the owner named the value — and the matcher
 * was broken for every Hebrew spelling an owner actually types while passing
 * every test, because the tests used the catalog's own spelling.
 *
 * So: for each labelled value of each term-declaring field, in each language,
 * a message consisting of a NATURAL INFLECTION of its label must ground it. The
 * inflections are generated from the label string — a clitic in front, a changed
 * final letter, a plural suffix — rather than written out per value, so a new
 * label is covered the day it lands and no word list exists to drift.
 *
 * Observed through the bypass check, because that is the check that compares a
 * chosen value against the owner's words.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe('a value the owner named, in the forms owners write', () => {
  const HEBREW = /[֐-׿]/;

  /** Spellings an owner plausibly types, derived from the label itself. */
  function inflections(label: string): string[] {
    const forms = [label];

    if (HEBREW.test(label)) {
      // A relative or definite clitic in front, which Hebrew attaches.
      forms.push(`ש${label}`, `ה${label}`);
      // The feminine singular verb ending exchanged for the plural one, which is
      // the inflection a prefix test cannot bridge.
      if (label.endsWith('ה')) {
        const plural = `${label.slice(0, -1)}ו`;
        forms.push(plural, `ש${plural}`, `ה${plural}`);
      }
    } else {
      // Latin: a suffix added, which the prefix path has always handled.
      forms.push(`${label}s`);
    }

    return forms;
  }

  /** Fields that declare terms, which is where the bypass check is active. */
  const fields = Object.entries(CATALOG.entities).flatMap(([entityKey, entity]) =>
    Object.entries(entity.fields)
      .filter(
        ([, field]) =>
          Object.keys(field.semanticTerms ?? {}).length > 0 && (field.enumValues?.length ?? 0) > 0
      )
      .map(([fieldKey, field]) => ({ entityKey, fieldKey, field }))
  );

  it('finds the fields it is meant to be checking', () => {
    expect(fields.length).toBeGreaterThan(3);
  });

  it.each(LANGUAGES)('every labelled value is grounded by its own inflections in %s', (language) => {
    for (const { entityKey, fieldKey, field } of fields) {
      for (const value of field.enumValues ?? []) {
        const label = (field.enumLabels?.[value] as Record<string, string> | undefined)?.[language];
        if (!label) continue;

        for (const form of inflections(label)) {
          const plan = {
            steps: [
              { id: 's1', op: 'find', entity: entityKey, where: [{ field: fieldKey, op: 'eq', value }] },
            ],
            answer: { text: 'x {s1.rows}', primary_step: 's1' },
          } as unknown as Plan;

          const bypassed = validatePlanWithAsks(plan, {
            message: `${form} ?`,
          }).problems.filter((p) => p.startsWith('a declared grouping was bypassed.'));

          expect({ entityKey, fieldKey, value, language, form, bypassed }).toEqual({
            entityKey,
            fieldKey,
            value,
            language,
            form,
            bypassed: [],
          });
        }
      }
    }
  });
});
