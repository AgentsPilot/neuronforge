/**
 * A Hebrew owner naming their own status must not be asked what they meant.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT WAS MEASURED, AND WHY EVERY GUARD PASSED WHILE IT WAS BROKEN
 *
 * The catalog's Hebrew enum labels are finite verb forms agreeing with a
 * singular feminine noun: sent is "נשלחה", paid is "שולמה", cancelled is
 * "בוטלה". An owner asking about several invoices writes the plural or the
 * adjectival form — "מבוטלות", "שבוטלו", "ששולמו", "שנשלחו" — and the matcher
 * was a prefix test that stripped at most one clitic, from [להבוש] only. So:
 *
 *   it could not bridge an inflection that changes the FINAL letter;
 *   it did not know the clitics מ or כ;
 *   it could not strip two stacked clitics ("המבוטלות" is ה + מ + the word).
 *
 * Six measured sentences with CORRECT filters all produced a question. Every
 * verbatim label matched, which is exactly why the guard tests passed: they
 * tested the catalog's own spelling and nothing an owner would type.
 *
 * These pin the owner's spellings instead, and they are observed through the
 * bypass check — the one check that compares a filtered value against the words
 * the owner used — because that is where the silence has to be true.
 *
 * The fix is a transformation of the script, not a vocabulary: strip up to two
 * clitics, then accept a shared prefix one character short of the whole word.
 * Nothing here lists a word, so a new label or a new value is covered the day it
 * lands.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { validatePlanWithAsks } from '../planner/validatePlan';
import type { Plan } from '../planner/Planner';

const find = (value: unknown, entity = 'invoices'): Plan =>
  ({
    steps: [{ id: 's1', op: 'find', entity, where: [{ field: 'status', op: 'eq', value }] }],
    answer: { text: 'הנה: {s1.rows}', primary_step: 's1' },
  }) as unknown as Plan;

/** The check that reads the owner's words against the value the plan chose. */
const bypass = (message: string, plan: Plan) =>
  validatePlanWithAsks(plan, { message }).problems.filter((p) =>
    p.startsWith('a declared grouping was bypassed.')
  );

describe('the owner said it, in Hebrew, in a form Hebrew uses', () => {
  const SAID: Array<[string, string, string]> = [
    ['חשבוניות מבוטלות', 'cancelled', 'adjectival plural, clitic מ, label בוטלה'],
    ['החשבוניות המבוטלות', 'cancelled', 'two stacked clitics, ה then מ'],
    ['חשבוניות שבוטלו', 'cancelled', 'relative ש and a changed final letter'],
    ['חשבוניות שנשלחו', 'sent', 'label נשלחה, said as שנשלחו'],
    ['החשבוניות ששולמו', 'paid', 'label שולמה, said as ששולמו'],
    ['חשבוניות באיחור', 'overdue', 'a prepositional label, which always worked'],
  ];

  it.each(SAID)('%s grounds %s (%s)', (message, value) => {
    expect(bypass(message, find(value))).toHaveLength(0);
  });

  it('still refuses the English inversion, which is the test it must not lose', () => {
    // "paid" against "unpaid invoices" fails on a shared prefix of ZERO, not on
    // a suffix one letter different, so the Hebrew rule cannot reach it — and
    // the Latin path is byte-identical anyway.
    expect(bypass('which invoices are unpaid?', find('paid'))).toHaveLength(1);
  });

  it('refuses a Hebrew word that shares nothing with the label', () => {
    // The rule is one character of slack on a shared prefix, not fuzziness:
    // "טיוטה" (draft) cannot ground "שולמה" (paid).
    expect(bypass('חשבוניות בטיוטה', find('paid'))).toHaveLength(1);
  });

  it('does not ground a two-letter needle, where one character of slack is everything', () => {
    // Guarded by a minimum needle length. Nothing in the catalog is this short,
    // and the rule has to be safe if something ever is.
    expect(bypass('חשבוניות', find('paid'))).toHaveLength(1);
  });

  it('is permissive about negation, here as everywhere, and that is deliberate', () => {
    /*
     * "חשבוניות שלא שולמו" — invoices that were NOT paid — grounds `paid`,
     * because the negation is a separate word and this family of checks reads
     * words rather than clauses. The same is true of the English token path:
     * "not partly refunded" contains the phrase.
     *
     * Recorded rather than fixed. A missed catch costs one wrong answer we
     * already live with; a false ask costs the owner's trust on the turn they
     * first meet the feature, and that is the direction this must fail in.
     */
    expect(bypass('חשבוניות שלא שולמו', find('paid'))).toHaveLength(0);
  });
});

describe('a label of two words', () => {
  it('matches as a phrase, at word boundaries', () => {
    const plan = find('partially_refunded');

    expect(bypass('which invoices are partly refunded?', plan)).toHaveLength(0);
    // The stored value normalises to the same two words, so either grounds it.
    expect(bypass('which invoices are partially refunded?', plan)).toHaveLength(0);
  });

  it('does not match inside a longer word', () => {
    // A raw substring test is the mechanism this file's own comment warns
    // against, two lines below where it was used.
    expect(bypass('which invoices are xpartly refundedy?', find('partially_refunded')))
      .toHaveLength(1);
  });
});
