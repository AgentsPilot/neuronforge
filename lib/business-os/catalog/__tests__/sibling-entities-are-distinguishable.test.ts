/**
 * Two entities that mean nearly the same thing have to SAY how they differ.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `label-collision.test.ts` beside this one stops two entities answering to the
 * same WORD. That is necessary and it is not sufficient: `plans` and
 * `plan_subscriptions` have distinct labels in all three languages and were
 * still confused in both directions, because nothing told the planner what ONE
 * ROW of each one is.
 *
 * Measured on the owner's live account, 2026-12-10:
 *
 *   "what is the total of my payment plans?"  → $90.00, which is
 *      sum(installment_amount) over plan_subscriptions: the per-period figure
 *      of the three clients who happen to be on a plan, not the value of
 *      anything this business sells. A wrong number that shipped.
 *   "כמה תשלומי תוכנית יש לי?" and "כמה תשלומים יש לי?" → refused, because the
 *      answer sentence counted one entity and the step counted the other.
 *
 * Sometimes the validator catches it and sometimes it ships, and that is the
 * argument for fixing the declaration rather than the check. So each of the
 * four `meaning` lines now states what one row is and names the sibling it is
 * confused with — catalog data only, no planner-side case.
 *
 * The assertions are deliberately about CONTENT, not wording: each line must
 * say what a row is, and must point at its sibling by key. A reword that keeps
 * both passes; a reword that drops either fails, which is the drift this
 * guards.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { CATALOG } from '../index';

const meaning = (key: string) => CATALOG.entities[key].meaning ?? '';

describe('a plan is not a subscription to one', () => {
  it.each([
    ['plans', ['plan_subscriptions', 'installments']],
    ['plan_subscriptions', ['plans', 'installments']],
  ] as const)('%s names the siblings it is confused with', (key, siblings) => {
    for (const sibling of siblings) expect(meaning(key)).toContain(sibling);
  });

  it('plans says a row is the OFFER', () => {
    expect(meaning('plans')).toMatch(/ONE ROW IS ONE OFFER/);
    // The measured wrong answer was a total. The line now says which column a
    // total of "my payment plans" comes from.
    expect(meaning('plans')).toContain('total_amount');
  });

  it('plan_subscriptions says a row is one CLIENT, and that totalling it is a different question', () => {
    expect(meaning('plan_subscriptions')).toMatch(/ONE ROW IS ONE CLIENT ON A PLAN/);
    expect(meaning('plan_subscriptions')).toContain('plans.total_amount');
  });
});

describe('a payment is not an instalment of one', () => {
  it.each([
    ['transactions', 'installments'],
    ['installments', 'transactions'],
  ] as const)('%s names %s', (key, sibling) => {
    expect(meaning(key)).toContain(sibling);
  });

  it('transactions says a row is money that MOVED', () => {
    expect(meaning('transactions')).toMatch(/ONE ROW IS ONE payment received or refund returned/);
  });

  it('installments says a row is a scheduled period', () => {
    expect(meaning('installments')).toMatch(/ONE ROW IS ONE SCHEDULED PERIOD/);
  });

  it('keeps the owed-money route intact in installments.meaning', () => {
    // `contacts.owes_money` reaches a debt by invoices AND by uncollected plan
    // periods, and both this line and `invoices.meaning` publish that to the
    // prompt. The sibling clause was appended, not substituted.
    expect(meaning('installments')).toContain('unpaid ones here AND the unpaid invoices');
    expect(meaning('invoices')).toContain('{= s1.value + s2.value }');
  });
});

describe('a Hebrew name has to be the entity\'s own', () => {
  /**
   * Entity choice is made from the header line, and that line renders the
   * ENGLISH labels plus the aliases — never the Hebrew label. So a Hebrew turn
   * sees an entity's Hebrew vocabulary only if it is declared as an ALIAS.
   *
   * Measured twice: "הצג לי את החשבונות מחוברים שלי" planned `find:invoices`
   * and listed unpaid bills, and "כמה חשבונות מחוברים היו לי בחודש שעבר?"
   * answered 2 from invoices under a sentence about connected accounts.
   * `חשבונות` is both "accounts" and "bills", `invoices` claims it as an alias,
   * and `channel_connections` had no Hebrew on its line at all. There was one
   * Hebrew candidate in the prompt and it was the wrong one.
   *
   * Hebrew entity matching is a SUBSTRING test (`\b` means nothing in a script
   * that glues prefixes onto nouns), so a longer Hebrew form always drags in
   * the shorter one. The invariant below is therefore about the prompt, not
   * about uniqueness: if your Hebrew label collides with another entity's
   * Hebrew vocabulary, you must put a Hebrew word of your own on your own line.
   */
  const hebrew = (s?: string) => Boolean(s && /[֐-׿]/.test(s));

  const hebrewForms = (key: string): string[] => {
    const entity = CATALOG.entities[key];
    return [entity.labels.one.he, entity.labels.many.he, ...(entity.aliases ?? [])]
      .filter(hebrew)
      .map((form) => form!.trim());
  };

  it('every entity whose Hebrew label collides declares a Hebrew alias', () => {
    const gaps: string[] = [];

    for (const key of Object.keys(CATALOG.entities)) {
      const labels = [CATALOG.entities[key].labels.one.he, CATALOG.entities[key].labels.many.he]
        .filter(hebrew)
        .map((form) => form!.trim());
      if (labels.length === 0) continue;

      const collides = labels.some((label) =>
        Object.keys(CATALOG.entities).some(
          (other) =>
            other !== key &&
            hebrewForms(other).some((form) => form !== label && label.includes(form))
        )
      );

      const declaresHebrew = (CATALOG.entities[key].aliases ?? []).some(hebrew);

      if (collides && !declaresHebrew) gaps.push(`${key} (${labels.join(', ')})`);
    }

    expect(gaps).toEqual([]);
  });

  it('channel_connections is named for a channel, not for a bill', () => {
    const connections = CATALOG.entities.channel_connections;

    // `חשבונות` is `invoices`' alias and `חוב` — debt — is inside `מחובר`, so
    // the singular collided too. `ערוץ` is claimed by nobody. The stem is
    // matched rather than the word, because the plural takes a non-final tsadi
    // (`ערוץ` → `ערוצי`).
    for (const label of [connections.labels.one.he, connections.labels.many.he]) {
      expect(label).toMatch(/ערוצ|ערוץ/);
      expect(label).not.toContain('חשבונ');
    }

    // And the words an owner actually types still reach it, from its own line,
    // where they are strictly more specific than `invoices`' `חשבונות`.
    expect(connections.aliases).toContain('חשבונות מחוברים');
  });
});

describe('a plural label has to be plural', () => {
  it('no queryable entity calls one row and many rows the same thing', () => {
    // `activities` had `many.en: "activity"`, so every generated probe read
    // "how many activity do I have?" — ungrammatical, and the sweep excluded
    // the entity rather than ask it. A singleton is exempt: there is only ever
    // one business profile, and "profiles" would be the wrong word.
    const same = Object.entries(CATALOG.entities)
      .filter(([, entity]) => entity.queryable !== false)
      .filter(([, entity]) => entity.labels.one.en === entity.labels.many.en)
      .map(([key]) => key);

    expect(same).toEqual([]);
  });
});
