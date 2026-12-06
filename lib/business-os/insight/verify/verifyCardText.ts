/**
 * May this generated card text be shown to its owner?
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO DEFECTS THE OWNER FOUND ON THEIR OWN DASHBOARD, ONE GUARD
 *
 * 1. A FIGURE THAT WAS NOT THE FINDING'S.
 *
 *    `ret_reschedule_churn` stored `affected_count: 1` and
 *    `threshold_value: 3`, and the card read "3 לקוחות שזזו פגישה 3 פעמים או
 *    יותר" — three clients. There is ONE. The narrator took the THRESHOLD, a
 *    policy constant describing when to fire, and printed it as a count of
 *    people. Same shape as the 275% refund rate and the "29 clients who missed
 *    meetings" where 29 was a count of empty hours.
 *
 * 2. TWO LANGUAGES IN ONE SENTENCE.
 *
 *    "2 פגישות לא נ invoiced, ₪450 לא התקבלו" — a Hebrew card with an English
 *    past participle welded into a Hebrew prefix. INV-4: no owner-facing
 *    string reaches an owner in the wrong language, by any path.
 *
 * Both are model output, so neither can be prevented by a type. Both CAN be
 * detected before the row is written, which is the difference between a card
 * that is wrong on a dashboard and a card that never shipped.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REJECTION MEANS FALL BACK, NOT FAIL
 *
 * The caller keeps template copy for exactly this. A templated sentence is
 * duller than a good generated one and infinitely better than a false one, and
 * failing the whole card would lose a true finding over its wording.
 *
 * Pure. No clock, no database, no logger: the caller logs what it rejected.
 *
 * @module lib/business-os/insight/verify/verifyCardText
 */

import { figuresIn, matchesAnyFigure, subjectMatchesCount } from './verifyClaim';

export type CardTextVerdict = { ok: true } | { ok: false; reason: string };

/**
 * Latin words that are legitimate inside Hebrew owner copy.
 *
 * Product and channel names an owner reads as names, not as English. Kept
 * deliberately short: anything not here is treated as a leak, because the
 * failure this catches is a stray English WORD and the cost of being strict is
 * a fallback sentence.
 */
const ALLOWED_LATIN = new Set([
  'gmail',
  'google',
  'outlook',
  'whatsapp',
  'sms',
  'zoom',
  'stripe',
  'paypal',
  'bit',
  'facebook',
  'instagram',
  'tiktok',
  'linkedin',
  'ils',
  'usd',
  'eur',
  'vat',
  'ok',
  'pdf',
  'url',
  'crm',
  'ai',
]);

/**
 * Latin-script words in a string, lowercased.
 *
 * Two letters or more, so an initial or a stray letter inside a number
 * ("4a") is not reported. Hyphenated and apostrophed forms count as one word.
 */
export function latinWordsIn(text: string): string[] {
  return (text.match(/[A-Za-z][A-Za-z'-]+/g) ?? []).map(w => w.toLowerCase());
}

/**
 * The figures this finding is allowed to state.
 *
 * `threshold_value` IS DELIBERATELY ABSENT, and that is the whole point of
 * defect 1. A threshold describes when we decided to speak, never what was
 * found, and the moment it is quotable a policy constant becomes a fact about
 * the owner's business.
 *
 * `affected_count` and the amount are the two the card is built to report.
 * `current_value` is what the detector measured, `percent_change` how far it
 * moved, and both are legitimately quotable.
 */
export function quotableFigures(insight: {
  affected_count?: number | null;
  current_value?: number | string | null;
  estimated_impact_usd?: number | string | null;
  percent_change?: number | string | null;
  total_correlated_impact_usd?: number | string | null;
}): number[] {
  const out: number[] = [];

  for (const raw of [
    insight.affected_count,
    insight.current_value,
    insight.estimated_impact_usd,
    insight.percent_change,
    insight.total_correlated_impact_usd,
  ]) {
    if (raw === null || raw === undefined) continue;
    const n = typeof raw === 'number' ? raw : parseFloat(String(raw));
    if (!Number.isFinite(n)) continue;
    out.push(Math.abs(n));
  }

  return out;
}

/**
 * Figures a sentence may carry without citing the finding.
 *
 * A day count, a percentage of the small kind, an ordinal: these appear in
 * ordinary phrasing ("in the last 7 days", "within 24 hours") and are not
 * claims about how much or how many. Only numbers ABOVE this floor have to be
 * the finding's own, which keeps the guard off normal language while still
 * catching "3 clients" when there is one.
 *
 * 0 and 1 are always allowed: "one client", "no invoices".
 */
const FREELY_SAYABLE = new Set([0, 1, 7, 14, 24, 30, 60, 90, 100]);

export function verifyCardText(input: {
  text: string;
  language: string;
  insight: Parameters<typeof quotableFigures>[0] & { affected_entity_type?: string | null };
}): CardTextVerdict {
  const { text, language, insight } = input;

  if (text.trim() === '') return { ok: true };

  if (language === 'he') {
    const strays = latinWordsIn(text).filter(word => !ALLOWED_LATIN.has(word));
    if (strays.length > 0) {
      return { ok: false, reason: `latin words in Hebrew copy: ${strays.slice(0, 4).join(', ')}` };
    }
  }

  /*
   * ───────────────────────────────────────────────────────────────────────
   * A COUNT OF PEOPLE MAY NOT BE CALLED A COUNT OF DOCUMENTS.
   *
   * `cash_revenue_at_risk` counts the PEOPLE who owe, across however many
   * invoices, and the card read "שלוש הצעות לא נענו" — three quotes. Three
   * people, sixteen invoices, zero quotes. The detector's own description
   * mentions "unanswered quotes" among what it totals, which is what the
   * model reached for.
   *
   * The figure guard cannot see this: the number was spelled as a WORD
   * (שלוש), and even as a digit the 3 is perfectly legitimate. Only the
   * NOUN is wrong.
   *
   * The mirror of the defect `verifyClaim` already catches — there a count
   * of empty hours became "29 clients who missed meetings". Same rule from
   * the other side: the noun has to match what was counted.
   *
   * Only fires when the text names documents and no people at all. A
   * sentence legitimately mentioning both ("3 people owe across 16
   * invoices") is correct and must pass.
   */
  if (!subjectMatchesCount(text, language, insight.affected_entity_type)) {
    return { ok: false, reason: 'a count of people described as documents' };
  }

  const allowed = quotableFigures(insight);
  const invented = figuresIn(text).filter(
    value => !FREELY_SAYABLE.has(value) && !matchesAnyFigure(value, allowed)
  );

  if (invented.length > 0) {
    /*
     * No allowed figures at all is not a licence to say anything. A finding
     * that reports no quantity has no business quoting one.
     */
    return {
      ok: false,
      reason: `figures the finding does not have: ${invented.slice(0, 4).join(', ')}`,
    };
  }

  return { ok: true };
}
