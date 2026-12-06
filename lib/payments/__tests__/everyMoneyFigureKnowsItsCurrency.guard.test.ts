/**
 * Money never crosses a currency, and nothing in the tree can start it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS ASSERTS ON SOURCE
 *
 * The two failures this guards are shapes, not values, so no amount of running
 * code will show them. Both were found by reading, and both would come back the
 * same way.
 *
 *   1. `CurrencyService.convert` / `convertFromUsd` / `convertToUsd` are live,
 *      float-based, and have ZERO callers. They divide by `rate_to_usd` and
 *      hand back a number with no record that it was converted. The platform's
 *      rule is that no figure may be converted or summed across currencies,
 *      with exactly one documented exception that lives outside this path and
 *      is pinned by its own guard. These three are a loaded gun: one import
 *      away from turning a visible refusal into an invisible wrong number.
 *
 *   2. `resolveUserCurrency` must keep reading the AUTHORITY and not the label.
 *      `scheduling_services.currency` is what a client is charged;
 *      `business_profiles.currency` is a default for new services and a label
 *      for sums, and on live data the two disagree for 37 of 171 invoices. The
 *      file's own header used to claim the profile column did not exist, which
 *      is the kind of wrong that invites someone to "fix" the resolver by
 *      pointing it at that column.
 *
 * Read as text rather than imported, because an import proves the module loads
 * and this is about what the module may not contain.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..');
const SEARCH_DIRS = ['lib', 'app', 'components', 'scripts'];
const CODE = /\.(ts|tsx)$/;

function sourceFiles(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }

  for (const entry of entries) {
    if (entry === 'node_modules' || entry === '.next' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (CODE.test(entry)) out.push(full);
  }

  return out;
}

const ALL_SOURCES = SEARCH_DIRS.flatMap(d => sourceFiles(join(ROOT, d)));

describe('money never crosses a currency', () => {
  it('found the tree, so these tests cannot pass vacuously', () => {
    expect(ALL_SOURCES.length).toBeGreaterThan(500);
  });

  it('nothing calls the float-based currency conversion helpers', () => {
    /*
     * `.convert(` alone is far too broad — V6's `IntentToIRConverter.convert()`
     * is a different thing entirely — so each name is matched against a
     * receiver that could plausibly be the currency service.
     */
    const FORBIDDEN = [
      /\bcurrencyService\s*\.\s*convert(ToUsd|FromUsd)?\s*\(/,
      /\bCurrencyService\s*\.\s*convert(ToUsd|FromUsd)?\s*\(/,
      /\.\s*convertToUsd\s*\(/,
      /\.\s*convertFromUsd\s*\(/,
    ];

    const offenders: string[] = [];

    for (const file of ALL_SOURCES) {
      // The definitions themselves, and this guard, are allowed to name them.
      if (file.endsWith(join('lib', 'services', 'CurrencyService.ts'))) continue;
      if (file.endsWith('everyMoneyFigureKnowsItsCurrency.guard.test.ts')) continue;

      const text = readFileSync(file, 'utf8');
      if (FORBIDDEN.some(pattern => pattern.test(text))) {
        offenders.push(file.slice(ROOT.length + 1));
      }
    }

    expect(offenders).toEqual([]);
  });

  it('the business currency is resolved from what is charged, not from the profile label', () => {
    const text = readFileSync(
      join(ROOT, 'lib', 'business-os', 'userCurrency.ts'),
      'utf8'
    );

    // The authority, per the project's currency rule.
    expect(text).toContain("from('scheduling_services')");

    /*
     * The label. Allowed to be DISCUSSED in the header — the header explains
     * precisely why it is not read — so only an actual query for it fails.
     */
    expect(text).not.toContain("from('business_profiles')");
  });
});
