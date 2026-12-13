/**
 * The invoice page says a cancelled bill is cancelled, and offers no way to
 * pay it (money audit 2026-12-11, #3).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `isCancelled` on this page means the `?payment=cancelled` query (a checkout
 * the client abandoned), not a bill the owner cancelled. So a cancelled bill
 * wore the "Pending" badge and showed the payment options, card form and bank
 * details included.
 *
 * Read on source: the page is a server component with a dozen data reads, and
 * what matters is the rendering rule, which the source states directly.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { publicMessages } from '@/lib/i18n/public-pages';

const PAGE = readFileSync(join(process.cwd(), 'app/invoice/[id]/page.tsx'), 'utf8');

describe('a cancelled bill on the invoice page', () => {
  it('is recognised from the bill itself, not from a query string', () => {
    expect(PAGE).toMatch(/const billCancelled = invoice\.status === 'cancelled'/);
  });

  it('never renders the payment options (card form or bank details)', () => {
    expect(PAGE).toContain('{!isPaid && !billCancelled && (');
  });

  it('wears a Cancelled badge instead of Pending', () => {
    expect(PAGE).toContain("t('billCancelledBadge')");
  });

  it('says there is nothing to pay', () => {
    expect(PAGE).toContain("t('billCancelled')");
    expect(PAGE).toContain("t('billCancelledDesc')");
  });

  it('has its copy in every language, with no em dash', () => {
    for (const locale of ['en', 'he', 'es'] as const) {
      const messages = publicMessages[locale] as Record<string, string>;
      for (const key of ['billCancelled', 'billCancelledDesc', 'billCancelledBadge']) {
        expect(typeof messages[key]).toBe('string');
        expect(messages[key].length).toBeGreaterThan(0);
        expect(messages[key]).not.toContain('—');
      }
    }
  });
});
