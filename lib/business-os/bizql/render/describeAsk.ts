/**
 * Turn an ask descriptor into the question the owner reads.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE SENTENCE IS BUILT HERE AND NOWHERE ELSE
 *
 * The check that notices a guess runs in `validatePlan`, which is synchronous,
 * pure, and has no idea what language the owner writes in. For a long time that
 * meant the owner was simply shown the note the software had written to itself:
 *
 *   "a declared grouping was bypassed."
 *
 * which they cannot act on, cannot tell from an answer, and which was then
 * stored as the question we were waiting on and fed back into the next prompt.
 *
 * So the validator emits a typed descriptor and this module turns it into words,
 * in the owner's language, from the catalog's own labels. Same division as
 * `describePlan` next door, and the same rule: no entity, status or field name
 * appears literally in this file. Everything comes from the catalog, so a new
 * enum value or a renamed status changes the question for free.
 *
 * WHAT A QUESTION MAY CONTAIN
 *
 *   plain language, one question, the owner's language throughout
 *   their own word for the thing, when we know which word that was
 *   the real values, when there are few enough AND all of them are labelled
 *     in that language
 *
 * and never: a field name, an operator, a step index, JSON, an entity key, or
 * any explanation of why we are unsure.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/bizql/render
 */

import { CATALOG, type FieldDef } from '@/lib/business-os/catalog';
import {
  MAX_OFFERED_VALUES,
  userLabelsFor,
  type PlanAsk,
  type UserEnumLabels,
} from '../planner/askDescriptor';
import { valueLabel } from './describePlan';

/**
 * The values this field may offer as one-tap choices, or an empty list.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A VALUE MAY BE OFFERED ONLY IF IT HAS A LABEL IN THE OWNER'S LANGUAGE.
 *
 * The catalog declares 33 enum sets and labels 21 of them. The eight currency
 * lists, the subscription status and the three insight enums carry no labels at
 * all, so offering them would print English storage tokens inside a Hebrew
 * sentence — the one thing a clarification must never do, since the owner cannot
 * tell whether the word they are being shown is theirs or ours.
 *
 * Tested against `enumLabels[value][language]` DIRECTLY rather than through
 * `labelOf` below, which falls back to English by design: a fallback would
 * satisfy this rule with the very output it exists to prevent.
 *
 * A field whose values come from the business's own table is offerable only when
 * those labels were loaded, because they ARE the owner's language.
 *
 * Lives here, in the render layer, because it takes a LANGUAGE and reads labels,
 * and the render layer is the only layer that has one.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function offerableValues(
  field: FieldDef,
  language: string,
  userEnumLabels?: UserEnumLabels
): string[] {
  const own = userLabelsFor(field, userEnumLabels);

  if (field.enumSource) {
    const values = own ? Object.keys(own) : [];
    // Their own label, in their own words, or nothing to offer.
    return values.length > 0 && values.length <= MAX_OFFERED_VALUES ? values : [];
  }

  const values = field.enumValues ?? [];
  if (values.length === 0 || values.length > MAX_OFFERED_VALUES) return [];

  const labelled = values.every((value) => {
    const labels = field.enumLabels?.[value] as Record<string, string> | undefined;
    return Boolean(labels?.[language]);
  });

  return labelled ? values : [];
}

export interface RenderedAsk {
  /** The sentence the owner reads. */
  question: string;
  /**
   * Tappable values, already in the owner's language.
   *
   * Empty whenever the field has too many values to offer, or any one of them
   * has no label in that language. A tap sends the LABEL back as an ordinary
   * message, so the transcript stays in one language and the reply grounds the
   * value by the same rule that refused it.
   */
  options: Array<{ value: string; label: string }>;
}

type Lang = string;

/**
 * One template per ask class per language.
 *
 * Shaped like `describePlan`'s `WORDS` table: a per-class, per-language sentence
 * is not a word list about the domain, and nothing in it names a status, an
 * entity or a plugin. The parts that vary come from the catalog.
 */
/**
 * "Which value did you mean?", for the three classes that ask exactly that.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE HEBREW FRAME IS GENDER-FREE ON PURPOSE.
 *
 * These sentences interpolate a catalog label into a fixed frame, and Hebrew
 * agrees with the noun: "לאיזה" is masculine, so it was wrong for `חשבוניות`
 * (feminine plural) and would be wrong again for any feminine field label such
 * as `עדיפות`. The catalog carries no gender, and no parity test can see an
 * agreement error, so the frame must be one that holds whatever is dropped into
 * it. "למה התכוונת ב…" asks the same question and agrees with nothing.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const whichValue: Record<Lang, (parts: Parts) => string> = {
  en: (p) => `Which ${p.field} did you mean, for the ${p.many}?`,
  he: (p) => `למה התכוונת ב${p.field} של ${p.many}?`,
  es: (p) => `¿A qué ${p.field} de ${p.many} te refieres?`,
};

const SENTENCES: Record<string, Record<Lang, (parts: Parts) => string>> = {
  /**
   * The flagship, and the only class that can always quote the owner's word.
   *
   * It fires because the model transcribed their word into the filter and the
   * schema refused it, so `saidWord` is the word they typed — which is what Q-3
   * asks for and what the generic sentence below could not deliver.
   */
  unknown_filter_word: {
    en: (p) =>
      `You do not have a ${p.field} called "${p.saidWord}" for ${p.many}. Which did you mean?`,
    he: (p) => `אין ${p.field} בשם "${p.saidWord}" ל${p.many}. למה התכוונת?`,
    es: (p) =>
      `No tienes un ${p.field} llamado "${p.saidWord}" para ${p.many}. ¿A cuál te refieres?`,
  },
  ungrounded_filter_value: whichValue,
  impossible_filter: whichValue,
  inherited_filter: {
    en: (p) => `Did you still mean only the ${p.many} with that ${p.field}, or all of them?`,
    he: (p) => `התכוונת רק ל${p.many} עם אותו ${p.field}, או לכולם?`,
    es: (p) => `¿Seguías refiriéndote solo a ${p.many} con ese ${p.field}, o a todos?`,
  },
  dropped_grouping: {
    en: (p) => `Only the ones that are ${p.term}, or all ${p.many}?`,
    he: (p) => `רק ${p.term}, או כל ה${p.many}?`,
    es: (p) => `¿Solo las que están ${p.term}, o todas las ${p.many}?`,
  },
  invented_date: {
    en: () => `Which date did you mean?`,
    he: () => `לאיזה תאריך התכוונת?`,
    es: () => `¿A qué fecha te refieres?`,
  },
  invented_figure: {
    en: () => `Which amount did you mean?`,
    he: () => `לאיזה סכום התכוונת?`,
    es: () => `¿A qué importe te refieres?`,
  },
  unidentified_subject: {
    en: () => `Who should this go to?`,
    he: () => `למי לשלוח?`,
    es: () => `¿A quién debo enviarlo?`,
  },
};

/**
 * The dead end, in words.
 *
 * Reached when the only question left is one already asked this turn-chain. A
 * sentence naming the page is actionable with one more action by the owner;
 * asking the same thing again is actionable with none, and a confident wrong
 * answer is worse than both.
 *
 * Names the page, never a route, a URL or a component: when a handoff carries a
 * real link (a later slice) only this sentence changes, not the decision that
 * produced it.
 */
/*
 * NO "WHICH «ENTITY» DID YOU MEAN" CLAUSE, in any language.
 *
 * One dead-end sentence serves every class, so a clause naming the entity was a
 * non-sequitur for three of them: for an unresolved DATE on a booking it read
 * "I am still not sure which bookings you mean", which is not what went wrong.
 * It also carried the Hebrew agreement error — masculine "לאיזה" against a
 * feminine plural noun — that no parity test can see. Saying only what is true
 * (I could not settle it; the page can) fixes both and is shorter.
 */
const HANDOFF: Record<Lang, (parts: Parts) => string> = {
  en: (p) =>
    p.many
      ? `I am still not sure what you meant, so I have not answered. You can do this on the ${p.many} page.`
      : `I am still not sure what you meant, so I have not changed anything.`,
  he: (p) =>
    p.many
      ? `אני עדיין לא בטוח למה התכוונת, ולכן לא עניתי. אפשר לעשות את זה בדף ה${p.many}.`
      : `אני עדיין לא בטוח למה התכוונת, ולכן לא שיניתי כלום.`,
  es: (p) =>
    p.many
      ? `Todavía no sé a qué te referías, así que no he respondido. Puedes hacerlo en la página de ${p.many}.`
      : `Todavía no sé a qué te referías, así que no he cambiado nada.`,
};

/**
 * The dead end with nothing to point at.
 *
 * For the model's own question repeated: there is no descriptor and so no
 * entity, and the sentence must still be in the owner's language.
 */
export function describeDeadEnd(language: Lang = 'en'): string {
  return pick(HANDOFF, language)({ many: '', field: '', term: '' });
}

interface Parts {
  /** Plural entity label, or '' when the subject is not a catalog entity. */
  many: string;
  /** Field label, already fallen back to a generic word if the catalog has none. */
  field: string;
  /** The owner's own unresolved word, when the check knew it. */
  saidWord?: string;
  /** A declared term, resolved to the values it stands for, in the owner's words. */
  term: string;
}

/**
 * A word for "the thing being filtered" when the catalog has no label.
 *
 * Needed because the raw field key must never appear in a question: a key is the
 * one word in the sentence the owner cannot check.
 */
const GENERIC_FIELD: Record<Lang, string> = {
  en: 'value',
  he: 'ערך',
  es: 'valor',
};

function pick<T>(table: Record<Lang, T>, language: Lang): T {
  return table[language] ?? table.en;
}

function labelOf(
  labels: Record<string, string> | undefined,
  language: Lang
): string | undefined {
  if (!labels) return undefined;
  return labels[language] ?? labels.en;
}

export function describeAsk(
  ask: PlanAsk,
  options: { language?: Lang; enumLabels?: UserEnumLabels } = {}
): RenderedAsk {
  const language = options.language ?? 'en';
  const { descriptor } = ask;

  const entity = CATALOG.entities[descriptor.entity];
  const field = descriptor.field ? entity?.fields[descriptor.field] : undefined;

  const many = labelOf(entity?.labels.many as Record<string, string> | undefined, language) ?? '';

  const parts: Parts = {
    many,
    field:
      labelOf(field?.labels as Record<string, string> | undefined, language) ??
      pick(GENERIC_FIELD, language),
    saidWord: descriptor.saidWord,
    /*
     * The TERM, said as what it stands for.
     *
     * The term key is ours and it is English, so a Hebrew reader asked about
     * "unpaid" is being asked about the one word in the sentence they cannot
     * check. Resolved through the same helper the answer line uses, it reads as
     * the actual values with the actual labels.
     */
    term:
      descriptor.term && entity && descriptor.field
        ? valueLabel(
            descriptor.entity,
            descriptor.field,
            field,
            { $semantic: descriptor.term },
            language,
            options.enumLabels
          )
        : '',
  };

  if (ask.exhausted) {
    return { question: pick(HANDOFF, language)(parts), options: [] };
  }

  const template = SENTENCES[descriptor.askClass];
  const question = template
    ? pick(template, language)(parts)
    : /*
       * Never a problem string, not even as a fallback.
       *
       * A class with no sentence is a gap in this table, which a parity test
       * fails on — the gap has to be visible to us, never to the owner. If one
       * ever slips through, a plain question is still a question.
       */
      pick(
        {
          en: 'I am not sure I understood that. Can you say it another way?',
          he: 'לא בטוח שהבנתי. אפשר לנסח את זה אחרת?',
          es: 'No estoy seguro de haberlo entendido. ¿Puedes decirlo de otra forma?',
        },
        language
      );

  return { question, options: offeredValues(ask, language, options.enumLabels) };
}

/**
 * The values this question may offer, with the words the owner reads.
 *
 * Offerability is decided by `offerableValues`, which tests the label in the
 * owner's language DIRECTLY — the renderer's own `labelOf` falls back to English
 * by design, so using it to decide would satisfy the rule with the very output
 * the rule exists to prevent: English tokens inside a Hebrew sentence.
 */
function offeredValues(
  ask: PlanAsk,
  language: Lang,
  enumLabels?: UserEnumLabels
): Array<{ value: string; label: string }> {
  const { descriptor } = ask;

  /*
   * Only a question about WHICH VALUE has values to offer.
   *
   * "Who should this go to?" would need real rows, which the write path already
   * resolves and asks about one layer down; a date and a figure have no closed
   * set at all.
   */
  const OFFERS_VALUES = new Set([
    'unknown_filter_word',
    'ungrounded_filter_value',
    'impossible_filter',
    'inherited_filter',
  ]);

  if (!OFFERS_VALUES.has(descriptor.askClass) || !descriptor.field) return [];

  const entity = CATALOG.entities[descriptor.entity];
  const field = descriptor.field ? entity?.fields[descriptor.field] : undefined;
  if (!entity || !field) return [];

  return offerableValues(field, language, enumLabels).map((value) => ({
    value,
    label: valueLabel(descriptor.entity, descriptor.field!, field, value, language, enumLabels),
  }));
}
