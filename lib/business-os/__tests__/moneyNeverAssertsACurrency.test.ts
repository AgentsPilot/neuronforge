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

import { readFileSync } from 'fs';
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
  const FILES = ['lib/business-os/IntentParser.ts', 'lib/business-os/chat/EntityResolver.ts'];

  it.each(FILES)('%s interpolates no bare currency symbol', file => {
    const code = stripComments(readFileSync(join(process.cwd(), file), 'utf8'));

    /*
     * The shape, not the character: a symbol immediately followed by an
     * interpolation is the claim. Comments are stripped first, so the notes
     * explaining this defect cannot satisfy the test about it.
     */
    expect(code).not.toMatch(/[$₪€£]\$\{/);
  });

  it.each(FILES)('%s goes through the one shared rule', file => {
    const code = stripComments(readFileSync(join(process.cwd(), file), 'utf8'));
    expect(code).toContain('moneySaid');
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
