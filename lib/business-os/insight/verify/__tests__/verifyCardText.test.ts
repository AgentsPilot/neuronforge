/**
 * The two card defects the owner found, pinned.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Both reached a live dashboard and both are model output, so a type could not
 * have stopped either. The guard runs before the row is written.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { verifyCardText, quotableFigures, latinWordsIn } from '../verifyCardText';

const churn = { affected_count: 1, current_value: 1, estimated_impact_usd: null };

describe('a threshold is not a finding', () => {
  it('rejects the live card that called one client three', () => {
    /*
     * THE DEFECT. `ret_reschedule_churn` stored `affected_count: 1` and
     * `threshold_value: 3`; the card read "3 לקוחות שזזו פגישה 3 פעמים או
     * יותר". The 3 is the policy constant that decides when to fire.
     */
    const verdict = verifyCardText({
      text: '3 לקוחות שזזו פגישה 3 פעמים או יותר',
      language: 'he',
      insight: churn,
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.reason).toContain('3');
  });

  it('never lists the threshold among the quotable figures', () => {
    /*
     * The root of it. A threshold describes when we decided to speak, never
     * what was found, and the moment it is quotable a policy constant becomes
     * a fact about the owner's business.
     */
    expect(quotableFigures({ affected_count: 1 } as never)).toEqual([1]);
    expect(
      quotableFigures({ affected_count: 1, threshold_value: 3 } as never)
    ).not.toContain(3);
  });

  it('accepts the honest version of the same sentence', () => {
    expect(
      verifyCardText({ text: 'לקוח אחד זז פגישה שוב ושוב', language: 'he', insight: churn })
        .ok
    ).toBe(true);
  });

  it('lets a card state its own count and its own money', () => {
    const verdict = verifyCardText({
      text: '16 חשבוניות פיגור בסך ₪4,871.7',
      language: 'he',
      insight: { affected_count: 16, estimated_impact_usd: '4871.70' },
    });

    expect(verdict.ok).toBe(true);
  });

  it('tolerates the rounding a model does to money', () => {
    /* ₪4,872 for ₪4,871.70 is the same claim; ₪8,246 is not. */
    const insight = { affected_count: 16, estimated_impact_usd: '4871.70' };

    expect(verifyCardText({ text: '₪4,872 בסיכון', language: 'he', insight }).ok).toBe(true);
    expect(verifyCardText({ text: '₪8,246 בסיכון', language: 'he', insight }).ok).toBe(false);
  });

  it('does not trip on ordinary phrasing', () => {
    /*
     * Day counts and the like appear in normal language and are not claims
     * about how much or how many. A guard that rejected them would be turned
     * off within a week.
     */
    const verdict = verifyCardText({
      text: 'לא היה קשר במשך 7 ימים, ואף אחד לא חזר תוך 24 שעות',
      language: 'he',
      insight: { affected_count: 1 },
    });

    expect(verdict.ok).toBe(true);
  });
});

describe('one language per card', () => {
  it('rejects the live card that welded English into Hebrew', () => {
    /* "2 פגישות לא נ invoiced, ₪450 לא התקבלו" reached the dashboard. */
    const verdict = verifyCardText({
      text: '2 פגישות לא נ invoiced, ₪450 לא התקבלו',
      language: 'he',
      insight: { affected_count: 2, estimated_impact_usd: '450.00' },
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.reason).toContain('invoiced');
  });

  it('allows the product names an owner reads as names', () => {
    const verdict = verifyCardText({
      text: 'הפניות מגיעות דרך Gmail ולא נענו',
      language: 'he',
      insight: { affected_count: 1 },
    });

    expect(verdict.ok).toBe(true);
  });

  it('leaves English cards alone', () => {
    expect(
      verifyCardText({
        text: '2 appointments were never invoiced',
        language: 'en',
        insight: { affected_count: 2 },
      }).ok
    ).toBe(true);
  });

  it('does not mistake a single letter for a word', () => {
    expect(latinWordsIn('גרסה a של הדוח')).toEqual([]);
    expect(latinWordsIn('נ invoiced')).toEqual(['invoiced']);
  });
});

describe('an empty string is not a defect', () => {
  it('passes, because absence is the caller’s business', () => {
    expect(verifyCardText({ text: '   ', language: 'he', insight: {} }).ok).toBe(true);
  });

  it('still refuses a figure from a finding that reports none', () => {
    /*
     * No quotable figures is not a licence to say anything: a finding with no
     * quantity has no business quoting one.
     */
    expect(verifyCardText({ text: 'יש 42 לקוחות', language: 'he', insight: {} }).ok).toBe(false);
  });
});

describe('the noun has to match what was counted', () => {
  /* Three PEOPLE owing across sixteen invoices, and zero quotes. */
  const owing = {
    affected_count: 3,
    estimated_impact_usd: '8246.69',
    affected_entity_type: 'contact',
  };

  it('rejects the live card that called three people three quotes', () => {
    const verdict = verifyCardText({
      text: 'שלוש הצעות לא נענו, ₪8,246.69 בסיכון',
      language: 'he',
      insight: owing,
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.reason).toContain('people');
  });

  it('catches it even though the figure guard cannot', () => {
    /*
     * The number was spelled as a WORD, and even as a digit the 3 is the
     * finding's own. Only the noun is wrong, which is why this needed a
     * separate rule rather than a stricter figure check.
     */
    expect(
      verifyCardText({ text: 'שלוש הצעות לא נענו', language: 'he', insight: owing }).ok
    ).toBe(false);
  });

  it('accepts a sentence that names the people', () => {
    expect(
      verifyCardText({
        text: '3 לקוחות חייבים לך ₪8,246.69',
        language: 'he',
        insight: owing,
      }).ok
    ).toBe(true);
  });

  it('accepts a sentence naming both, because that is accurate', () => {
    /* People counted, invoices mentioned as what they owe across. */
    expect(
      verifyCardText({
        text: '3 לקוחות עם חשבוניות פתוחות בסך ₪8,246.69',
        language: 'he',
        insight: owing,
      }).ok
    ).toBe(true);
  });

  it('leaves a genuine document count alone', () => {
    expect(
      verifyCardText({
        text: '16 חשבוניות פיגור בסך ₪4,871.7',
        language: 'he',
        insight: { affected_count: 16, estimated_impact_usd: '4871.70', affected_entity_type: 'invoice' },
      }).ok
    ).toBe(true);
  });
});
