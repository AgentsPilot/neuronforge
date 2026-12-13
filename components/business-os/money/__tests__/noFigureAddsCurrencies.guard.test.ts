/**
 * No money figure on the Money page or the CRM client card adds currencies.
 *
 * Money audit 2026-12-11, item #8. `totalMoney` keeps a flat field beside
 * `byCurrency`; the flat one is a sum across currencies, and printing it in one
 * currency turned ₪5,000 and $100 into "₪5,100". Both surfaces printed it:
 *
 *   MoneyFlowPage    `asMoney(collected)` etc., labelled with the first currency
 *   PaymentsSection  `formatCurrency(totals.x, moneyItems[0].currency)` and
 *                    `formatCurrency(groupTotal, rows[0].currency)`
 *
 * Source-level, because both are client components with no harness; the
 * arithmetic itself is pinned in `lib/payments/__tests__/figuresByCurrency`.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..', '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

const PAGE = read('components/business-os/money/MoneyFlowPage.tsx');
const CRM = read('components/crm/contact-drawer/PaymentsSection.tsx');

describe('the Money page prints one figure per currency', () => {
  it('has no single-currency formatter over the flat totals', () => {
    expect(PAGE).not.toMatch(/\basMoney\(/);
  });

  it('draws the proportional bar only when there is one currency', () => {
    expect(PAGE).toMatch(/currencyCount\(shown\?\.byCurrency\)\s*<=\s*1/);
  });
});

describe('the CRM client card prints one figure per currency', () => {
  it('never labels a total with the first row', () => {
    expect(CRM).not.toMatch(/formatCurrency\([^)]*moneyItems\[0\]\.currency\)/);
    expect(CRM).not.toMatch(/formatCurrency\(groupTotal, rows\[0\]\.currency\)/);
  });

  it('reads the per-currency buckets', () => {
    expect(CRM).toMatch(/totals\.byCurrency/);
    expect(CRM).toMatch(/groupTotalsByCurrency\(/);
  });
});
