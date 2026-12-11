/**
 * A figure of the owner's money carries its own currency, or no symbol at all.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE AUDIT THAT FOUND THIS
 *
 * The plan's C0 money-honesty list no longer exists: it lived in a version of
 * the plan file that was overwritten, and the surviving note says only that the
 * section was stale and needed re-auditing. So money honesty was re-audited
 * from the code on 2026-12-06, and the worst finding was a contradiction.
 *
 *   `IntentParser`         `$` + service price      hardcoded dollar
 *   `IntentParser`         `$` + draft invoice      hardcoded dollar
 *   `chat/EntityResolver`  shekel + service price   hardcoded shekel
 *   `chat/EntityResolver`  shekel + invoice amount  hardcoded shekel
 *
 * The SAME two figures, with opposite hardcoded currencies, both live and both
 * reached from `app/api/business-os/chat/route.ts`. On one account at most one
 * of them could be right; for a business billing in euros neither was.
 *
 * CLAUDE.md is explicit: `scheduling_services.currency` is the authority for
 * what a client is charged, and `business_profiles.currency` is only a default
 * for new services and a label for sums.
 *
 * @module lib/business-os/__tests__/moneyNeverAssertsACurrency
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { stripComments } from '@/tests/helpers/source-scan';
import { moneySaid } from '../moneySaid';

describe('moneySaid', () => {
  it('uses the currency it is given', () => {
    expect(moneySaid(250, 'ILS')).toContain('250');
    expect(moneySaid(250, 'ILS')).not.toBe('250');
  });

  it('says the bare number when no currency is known', () => {
    /*
     * The story-route decision, applied everywhere: defaulting to dollars is
     * the bug rather than the fallback. A wrong symbol is a false claim about
     * what a client was charged; a bare number is merely incomplete.
     */
    expect(moneySaid(250)).toBe('250');
    expect(moneySaid(250, null)).toBe('250');
    expect(moneySaid(250, '')).toBe('250');
    expect(moneySaid(250, 'US')).toBe('250');
  });

  it('never invents a symbol for a currency it does not recognise', () => {
    /*
     * `Intl` does not throw on an unknown three-letter code: it prints the code
     * itself ("XYZ 250"), which is exactly the honest answer and the reason the
     * `catch` in `moneySaid` is a backstop rather than the main path. What
     * matters is the negative: no symbol is invented for it.
     */
    const said = moneySaid(250, 'XYZ');
    expect(said).toContain('XYZ');
    expect(said).toContain('250');
    expect(said).not.toMatch(/[$₪€£]/);
  });

  it('returns null for an absent amount, so a caller can omit the clause', () => {
    /*
     * Absence is not zero (INV-1). A `|| 0` beside a hardcoded symbol is how
     * an unstated amount became a real "$0 invoice" in the chat.
     */
    expect(moneySaid(null)).toBeNull();
    expect(moneySaid(undefined)).toBeNull();
    expect(moneySaid(Number.NaN)).toBeNull();
  });

  it('keeps a zero that was actually measured', () => {
    /* Zero is a real figure when something reported it. Only absence is null. */
    expect(moneySaid(0, 'ILS')).toContain('0');
  });
});

describe('no owner-facing money string hardcodes a currency', () => {
  /**
   * THE TWO OFFENDERS WERE DELETED RATHER THAN FIXED.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `IntentParser` and `chat/EntityResolver` were the chat v1 and the un-landed
   * redesign. Both were dead code still reachable from `app/api/business-os/
   * chat/route.ts`, and both are gone with the rest of the dead chat stacks
   * (2026-12-09): only chat v4 / BizQL remains.
   *
   * So the audit becomes a REGRESSION GUARD. It no longer reads those files for
   * a bad shape — there is no file to read — it asserts they have not come
   * back. Deleting this block instead would lose the only record that these two
   * sites ever disagreed about the same figure, which is the whole finding.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const DELETED = [
    'lib/business-os/IntentParser.ts',
    'lib/business-os/chat/EntityResolver.ts',
    'lib/business-os/ChatCommandExecutor.ts',
    'app/api/business-os/chat/route.ts',
  ];

  it.each(DELETED)('%s stays deleted', file => {
    expect(existsSync(join(process.cwd(), file))).toBe(false);
  });

  it('the live chat renderer is the one that must stay honest', () => {
    /*
     * `AnswerRenderer` is where a v4 answer gets its symbol. It still carries a
     * `|| 'USD'` default at two sites, which contradicts the rule below — that
     * is a known, separate piece of work, so this asserts only the shape the
     * deleted files failed: a symbol glued to an interpolation.
     */
    const code = stripComments(
      readFileSync(join(process.cwd(), 'lib/business-os/bizql/render/AnswerRenderer.ts'), 'utf8')
    );
    expect(code).not.toMatch(/[$₪€£]\$\{/);
  });

  it('the shared rule takes no default currency, so a caller cannot pass one', () => {
    /*
     * The guard that matters most. Give this function a default and every call
     * site that does not know the currency will quietly supply the business
     * default, and the figure becomes a claim again.
     */
    const src = stripComments(
      readFileSync(join(process.cwd(), 'lib/business-os/moneySaid.ts'), 'utf8')
    );
    expect(src).not.toMatch(/currency[^)]*=\s*['"][A-Z]{3}['"]/);
  });
});
