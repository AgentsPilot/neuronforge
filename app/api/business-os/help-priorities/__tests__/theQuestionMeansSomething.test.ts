/**
 * The question can only store an answer the ranking can act on.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE FAILURE THIS GUARDS AGAINST
 *
 * An owner answers a question, the answer is stored, and it lifts nothing —
 * because the key she chose resolves to no detector category. She would have
 * been asked for nothing, and the only symptom is an absence, which is the
 * hardest kind to notice.
 *
 * So the route REFUSES an unknown key rather than dropping it, and the options
 * are imported from `whatSheCaresAbout` rather than re-listed, so the question
 * and the ranking cannot drift apart.
 *
 * @module app/api/business-os/help-priorities/__tests__/theQuestionMeansSomething
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { stripComments } from '@/tests/helpers/source-scan';
import {
  CATEGORIES_FOR_CONCERN,
  HELP_PRIORITY_OPTIONS,
  isHelpPriority,
  concernMultiplier,
  STATED_LIFT,
  type DetectorCategory,
} from '@/lib/business-os/insight/prioritizer/whatSheCaresAbout';

describe('every option the question offers can change the order', () => {
  it.each(HELP_PRIORITY_OPTIONS)('%s maps to at least one category', key => {
    const categories = CATEGORIES_FOR_CONCERN[key];
    expect(categories).toBeDefined();
    expect(categories.length).toBeGreaterThan(0);
  });

  it.each(HELP_PRIORITY_OPTIONS)('%s actually lifts the category it names', key => {
    /*
     * The end-to-end claim, not just the mapping: choosing this key lifts a
     * finding in its own category. A key that mapped to a category the
     * multiplier ignored would pass the test above and still do nothing.
     */
    for (const category of CATEGORIES_FOR_CONCERN[key]) {
      expect(concernMultiplier(category, { painPoints: null, goals: null, stated: [key] })).toBe(
        STATED_LIFT
      );
    }
  });

  it('covers every detector category, so no finding is unreachable', () => {
    /*
     * ⚠️ THE CHECK THAT FOUND A REAL GAP. `sales` was covered by no concern
     * key at all, so `sales_stalled` and `sales_reply_slow` could never be
     * lifted whatever she said — and `sales_stalled` fires on live accounts.
     * `reply_faster` was added for it.
     */
    const ALL: DetectorCategory[] = [
      'cash_flow',
      'conversion',
      'retention',
      'acquisition',
      'operations',
      'sales',
      'pricing',
    ];
    const reachable = new Set<string>();
    for (const key of HELP_PRIORITY_OPTIONS) {
      for (const category of CATEGORIES_FOR_CONCERN[key]) reachable.add(category);
    }

    expect(ALL.filter(category => !reachable.has(category))).toEqual([]);
  });

  it('offers one option per category rather than every synonym', () => {
    /*
     * Fourteen keys collapse onto seven categories. Offering all of them would
     * ask her to choose between synonyms, and the answer would be the same
     * whichever she picked. Six is the number of distinguishable answers.
     */
    expect(HELP_PRIORITY_OPTIONS.length).toBeLessThan(Object.keys(CATEGORIES_FOR_CONCERN).length);
    expect(new Set(HELP_PRIORITY_OPTIONS).size).toBe(HELP_PRIORITY_OPTIONS.length);
  });

  it('refuses a key it does not offer', () => {
    expect(isHelpPriority('get_paid_faster')).toBe(true);
    /* A real concern key, but not one the question offers: still refused, so a
       caller cannot widen the question by hand. */
    expect(isHelpPriority('late_payments')).toBe(false);
    expect(isHelpPriority('anything_else')).toBe(false);
    expect(isHelpPriority(null)).toBe(false);
  });
});

describe('the route and the control cannot drift from the ranking', () => {
  const route = stripComments(
    readFileSync(join(process.cwd(), 'app/api/business-os/help-priorities/route.ts'), 'utf8')
  );
  const control = stripComments(
    readFileSync(
      join(process.cwd(), 'components/business-os/settings/HelpPrioritiesSection.tsx'),
      'utf8'
    )
  );

  it('the route validates against the shared option list', () => {
    expect(route).toContain('HELP_PRIORITY_OPTIONS');
    /* `z.enum` over the shared list, so an unknown key is a 400 and not a
       silently stored no-op. */
    expect(route).toMatch(/z\.enum\(HELP_PRIORITY_OPTIONS\)/);
  });

  it('the control renders the shared option list rather than its own', () => {
    expect(control).toContain('HELP_PRIORITY_OPTIONS');
    /* No hand-written key anywhere in the control: the labels are built from
       the shared list. */
    expect(control).not.toMatch(/'(get_paid_faster|reply_faster|grow_clients)'/);
  });

  it('the route writes the confirmation stamp with the answer', () => {
    /*
     * The timestamp is the provenance. Priorities stored without it are
     * discarded by the reader, so a save that omitted it would look like it
     * worked and change nothing.
     */
    expect(route).toContain('confirmedAt');
    expect(route).toContain('saveHelpPriorities');
  });

  it('the route logs how many she chose, never which', () => {
    /*
     * What an owner says she struggles with is hers, and an audit row is read
     * by operators. The count is enough to know the question is being used.
     */
    expect(route).toMatch(/chosen:\s*parsed\.data\.priorities\.length/);
    /*
     * `details`, which is the field `AuditLogInput` actually has — this first
     * said `metadata`, which the type does not carry, so the negative
     * assertion was vacuous as well as the write being a type error.
     */
    expect(route).toMatch(/details:\s*\{[^}]*chosen:/);
    expect(route).not.toMatch(/details:\s*\{[^}]*priorities:\s*parsed/);
  });

  it('the control saves only on an explicit press', () => {
    /*
     * A checkbox that wrote on change would stamp the confirmation the moment
     * she explored the options. Exploring is not answering.
     */
    expect(control).toMatch(/onClick=\{save\}/);
    expect(control).not.toMatch(/onChange=\{[^}]*save\b/);
  });
});
