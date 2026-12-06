/**
 * A denominator reaches the owner as a sentence, or it does not reach her.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE CARD CARRIES ONE AT ALL
 *
 * `hasRealBaseline` is false on 142 of 145 live insights, measured 2026-12-06,
 * and on every one of the four accounts checked that day. There is no "up
 * from" to be had on almost any card, so the population the finding was drawn
 * from is the only honest way to say how big it is: 16 overdue out of the 24
 * invoices she is waiting on.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS GUARD ENUMERATES INSTEAD OF SCANNING
 *
 * The key is BUILT: `insight.denominator.${unit}`. No literal scan can find
 * it, so nothing would notice a unit with no authored sentence — and `t()`
 * returns the KEY when a key is missing, which means the failure mode is the
 * string `insight.denominator.unpaid_invoice` printed to an owner. In Hebrew
 * that is Latin script and an identifier, breaching INV-4 twice over.
 *
 * The card refuses that by comparing the rendered text with the key. Two of
 * these tests assert on SOURCE because the failure is a shape: a card that
 * stopped comparing would render perfectly well, in English, until somebody
 * added the first unit nobody had written copy for.
 *
 * ⚠️ A NUMBER WITH NO NOUN IS THE WHOLE PROBLEM. `countNouns.ts` exists
 * because a count of empty calendar hours reached a weekly note as "29 clients
 * missed their appointments", to a practice with six clients. The unit here
 * names the POPULATION (`unpaid_invoice`), not the entity, because the share
 * is only true of the set it was counted over.
 *
 * @module lib/business-os/insight/__tests__/theDenominatorIsSayable.guard
 */

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { stripComments } from '@/tests/helpers/source-scan';
import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';

const DICTS: Array<[string, Record<string, string>]> = [
  ['en', en as unknown as Record<string, string>],
  ['he', he as unknown as Record<string, string>],
  ['es', es as unknown as Record<string, string>],
];

const CATALOG = join(process.cwd(), 'lib/business-os/insight/detectors/catalog');
const CARD = join(process.cwd(), 'components/business-os/insight/InsightAdvisorCard.tsx');

/** Every `sampleUnit` any detector declares, read from the catalogue itself. */
function declaredUnits(): string[] {
  const units = new Set<string>();
  for (const file of readdirSync(CATALOG).filter(f => f.endsWith('Detector.ts'))) {
    const code = stripComments(readFileSync(join(CATALOG, file), 'utf8'));
    for (const m of code.matchAll(/sampleUnit:\s*'([a-z0-9_]+)'/g)) units.add(m[1]);
  }
  return [...units].sort();
}

describe('every declared unit has an authored sentence', () => {
  const units = declaredUnits();

  it('found at least one unit, so this suite cannot pass by scanning nothing', () => {
    expect(units.length).toBeGreaterThan(0);
  });

  /*
   * BOTH VARIANTS, because the card chooses between them.
   *
   * `<unit>` is the partial share and `<unit>_all` is the case where every one
   * of them is affected — which live data shows is the COMMON case, not an
   * edge: two of four accounts had every unpaid invoice overdue. A missing
   * `_all` would print a raw key on the majority of real cards.
   */
  const VARIANTS = ['', '_all'];

  it.each(DICTS)('%s has a sentence for every unit, in both variants', (_name, dict) => {
    const missing: string[] = [];
    for (const unit of units) {
      for (const suffix of VARIANTS) {
        const key = `insight.denominator.${unit}${suffix}`;
        if (!dict[key]) missing.push(key);
      }
    }
    expect(missing).toEqual([]);
  });

  it.each(DICTS)('%s names both numbers in the partial sentence', (_name, dict) => {
    /*
     * A sentence missing `{total}` drops the denominator and says "16 of the
     * invoices you are waiting on", which is the card quietly going back to
     * what it said before. Missing `{affected}` loses the finding itself.
     */
    const incomplete = units.filter(unit => {
      const text = dict[`insight.denominator.${unit}`];
      return !text || !text.includes('{affected}') || !text.includes('{total}');
    });
    expect(incomplete).toEqual([]);
  });

  it.each(DICTS)('%s names the total in the whole-share sentence', (_name, dict) => {
    /*
     * `{affected}` is deliberately NOT required here: when every one of them
     * is affected, printing the same number twice is what made "5 of the 5"
     * read like a bug in the first place. The total still must appear, or the
     * sentence loses the only figure it has.
     */
    const incomplete = units.filter(unit => {
      const text = dict[`insight.denominator.${unit}_all`];
      return !text || !text.includes('{total}');
    });
    expect(incomplete).toEqual([]);
  });

  it('the card picks the whole-share variant when nothing is left over', () => {
    const card = stripComments(readFileSync(CARD, 'utf8'));
    expect(card).toMatch(/affected\s*===\s*total\s*\?\s*'_all'/);
  });

  it('comments are stripped before the scan, so a unit named in prose is not counted', () => {
    /* The same discipline the other source guards keep: a sentence ABOUT a
       unit must not satisfy a test looking for a declared one. */
    const sample = stripComments("/* sampleUnit: 'ghost_unit' */ const x = 1;");
    expect(sample).not.toContain('ghost_unit');
  });
});

describe('the card will not print a key at an owner', () => {
  const source = stripComments(readFileSync(CARD, 'utf8'));

  it('compares the rendered text with the key before rendering', () => {
    /*
     * `t()` returns the key when a key is missing. Without this comparison an
     * unknown unit renders `insight.denominator.<unit>` on the card.
     */
    expect(source).toMatch(/text\s*===\s*key/);
  });

  it('refuses a share greater than one', () => {
    /*
     * Rows written before the detector learned to check this still exist, so
     * the card checks too. "2 of your 1 invoices" reads as a bug because it is.
     */
    expect(source).toMatch(/affected\s*>\s*total/);
  });

  it('requires a positive total, so "of your 0" cannot be said', () => {
    expect(source).toMatch(/total\s*<=\s*0/);
  });

  it('builds the key from the unit rather than hardcoding one detector', () => {
    expect(source).toContain('insight.denominator.${unit}');
  });
});
