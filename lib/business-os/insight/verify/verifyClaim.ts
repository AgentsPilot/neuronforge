/**
 * One check between a model and an owner.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHERE THIS CAME FROM, AND WHY IT IS NOT IN `verifyPriorities` ANY MORE
 *
 * `verifyPriorities` was written for the weekly summary's "do this first" list,
 * after a live Hebrew verdict read "Send reminders to 29 clients who missed
 * meetings" to a practice with SIX clients. The narrative had been correct —
 * "there are 29 empty hours" in one paragraph, "send reminders to clients who
 * did not show up" in another — and the priority fused two true halves into one
 * false sentence. A prompt cannot be relied on never to do that again: the same
 * account produced a correctly worded version of the same figure a fortnight
 * earlier, from the same instructions.
 *
 * The rule it arrived at is not about priorities. It is about ANY owner-facing
 * line a model wrote that carries a number:
 *
 *   1. it must name the finding it came from, and that finding must be real;
 *   2. every figure in it must be one of that finding's own figures, or a rate
 *      handed over with the line;
 *   3. it must not pin a non-people count onto people.
 *
 * A line with no figures passes untouched. "Call the three people who have not
 * paid" is the shape the feature exists to produce, and these rules police only
 * the arithmetic.
 *
 * So the check lives here and `verifyPriorities` is its FIRST CALLER rather than
 * its owner. The advisor's condition and prescription lines need exactly this,
 * and the plan is explicit that they must not get a second implementation of
 * it: a second verifier is a second set of bugs, and the one thing worse than
 * an unchecked sentence is two checkers that disagree about whether it passed.
 *
 * Deliberately only the arithmetic. Not a style checker, not a language
 * checker, not a truth oracle, and nothing here reads a database.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DROP REASONS ARE PART OF THE CONTRACT
 *
 * They are logged and read when a card looks wrong, and three are asserted by
 * `weeklyPrioritiesTellTheTruth`. They are produced here verbatim, and the two
 * arithmetic helpers were MOVED rather than rewritten, so that extracting this
 * changed no behaviour whatsoever.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/business-os/insight/verify/verifyClaim
 */

import { isPeopleCount, mentionsDocuments, mentionsPeople } from '../health/countNouns';

/** The finding a line cites, and the only figures it may be quoted with. */
export interface ClaimSource {
  id: string;
  /** Figures this finding owns: its count, its money, its percentage. */
  figures: number[];
  /** `affected_entity_type` — what the count is OF. */
  entityType?: string | null;
}

export type ClaimVerdict = { ok: true } | { ok: false; reason: string };

/**
 * Every number in a sentence, as integers.
 *
 * Thousands separators are stripped first, so "₪11,600" is one figure and not
 * two. A decimal is floored to its whole part, because the figures it is
 * compared against are rounded on the way into the prompt and a rate of 48.4
 * must still match "48%".
 */
export function figuresIn(text: string): number[] {
  const normalised = text.replace(/(\d)[,\s  ](?=\d{3})/g, '$1');

  return (normalised.match(/\d+(?:\.\d+)?/g) ?? []).map(n => Math.floor(Number(n)));
}

/** Tolerant comparison: the prompt rounds, the model rounds again. */
export function matchesAnyFigure(value: number, allowed: number[]): boolean {
  return allowed.some(a => {
    const whole = Math.floor(a);
    if (whole === value) return true;

    /*
     * Money is the one quantity a model legitimately re-renders: ₪11,600 said
     * as "11.6 thousand", or rounded to 12,000 in a short line. Within 2% of a
     * four-figure sum is the same claim; a different figure entirely is not.
     */
    return whole >= 1000 && Math.abs(whole - value) <= whole * 0.02;
  });
}

/**
 * May this line be shown?
 *
 * `source` is the finding the line cited, already resolved by the caller.
 * Absent means the citation named nothing that exists — which is itself a
 * verdict, once the line carries a figure.
 */
export function verifyClaim(input: {
  text: string;
  /** What the line said it came from, whether or not it resolved. */
  citedId?: string | null;
  source?: ClaimSource;
  /** Figures legal regardless of the source: measured rates from the same summary. */
  allowedFigures?: number[];
  language: string;
}): ClaimVerdict {
  const text = (input.text ?? '').trim();
  if (!text) return { ok: false, reason: 'no title' };

  const numbers = figuresIn(text);

  /*
   * A figure with no source. The exact shape of the live fault: the model wrote
   * "29" and cited nothing, so there was nothing to check it against and no way
   * for the reader to click through to what it meant.
   */
  if (numbers.length > 0 && !input.source) {
    return {
      ok: false,
      reason: input.citedId
        ? `cites an unknown issue (${input.citedId})`
        : 'carries a number but names no issue it came from',
    };
  }

  if (!input.source) return { ok: true };

  const unsupported = numbers.filter(
    n => !matchesAnyFigure(n, [...input.source!.figures, ...(input.allowedFigures ?? [])])
  );

  if (unsupported.length > 0) {
    return {
      ok: false,
      reason: `figure ${unsupported.join(', ')} is not one of this issue's own numbers`,
    };
  }

  /*
   * The subject check. A count of hours, invoices or pages must not be handed
   * to people — that single substitution is what turned 29 empty hours into 29
   * clients.
   *
   * Only applied when the line actually carries a figure: "ask clients how they
   * heard about you", filed under an insight about enquiry sources, is a fine
   * sentence about people with no count to misplace.
   */
  if (
    numbers.length > 0 &&
    !isPeopleCount(input.source.entityType) &&
    mentionsPeople(text, input.language)
  ) {
    return {
      ok: false,
      reason: `attaches a count of ${input.source.entityType ?? 'something else'} to people`,
    };
  }

  return { ok: true };
}

/**
 * Does the sentence name the right KIND of thing for this count?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SUBJECT CHECK LIVES HERE, AND ONLY HERE.
 *
 * `mentionsPeople` + `isPeopleCount` together are the test that caught "29
 * clients who missed meetings" where 29 was a count of empty HOURS. Pairing
 * them anywhere else is a second opinion about one question, which
 * `oneVerifierOnly.guard.test.ts` refuses — correctly, and it refused this
 * function's first draft when it was written inside `verifyCardText`.
 *
 * So the mirror case lives beside the original: a count of PEOPLE rendered as
 * a count of documents. `cash_revenue_at_risk` counts the people who owe, and
 * a card read "שלוש הצעות לא נענו" — three quotes, when there were three
 * people and sixteen invoices.
 *
 * Returns false only when the text names documents and NO people. A sentence
 * naming both ("3 clients with open invoices") is accurate and passes.
 */
export function subjectMatchesCount(
  text: string,
  language: string,
  entityType: string | null | undefined
): boolean {
  if (!isPeopleCount(entityType)) return true;

  return !(mentionsDocuments(text, language) && !mentionsPeople(text, language));
}
