/**
 * A card payment is recorded as WHAT WAS SOLD, never as an English sentence.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS GUARD EXISTS
 *
 * Both webhook call sites used to write
 *
 *     description: `Payment for invoice ${platformInvoice.invoice_number}`
 *
 * into `payment_transactions.description`. That column is not a label the UI can
 * translate — it is stored text, written once and read by every language — and
 * three places read it back: the money page (`moneyItems`), the Excel ledger
 * (`ledgerService`) and the client statement (`contactStatement`). A Hebrew
 * business therefore sent its own clients statements with an English sentence in
 * them, and nothing in `translations/he.ts` could reach it. 78 rows across five
 * accounts were written that way before it was caught.
 *
 * The cure is the one `planPeriodText` already uses for the same fault: do not
 * persist a phrase, persist the thing. The invoice's own first line item is what
 * was sold, already in the owner's language.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY IT IS A SOURCE GUARD AND NOT A ROUTE TEST
 *
 * `connectPath.characterisation` already drives the real route and snapshots the
 * row that reaches the repository, so the wiring is covered there — and its
 * fixtures carry no `line_items`, which is why all ten of its snapshots show the
 * invoice-number FALLBACK and none of them prove the line-item path.
 *
 * That is the gap this file closes. It tests `invoicePaymentDescription`'s rule
 * directly, including the branch no fixture reaches, and asserts that neither
 * call site has drifted back to a sentence.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const ROUTE = readFileSync(join(process.cwd(), 'app/api/stripe/webhook/route.ts'), 'utf8');

/*
 * The helper's rule, restated.
 *
 * Not imported: the route is a Next handler that pulls in Stripe, Supabase and
 * the whole repository layer at module load, and a guard about one string
 * should not need any of that standing up. The source assertions below are what
 * keep this restatement honest — if the real helper stops being this rule, the
 * shape assertions fail.
 */
function describe_(invoice: {
  invoice_number: string;
  line_items?: Array<{ description?: string | null }> | null;
}): string {
  const sold = invoice.line_items?.[0]?.description?.trim();
  return sold || invoice.invoice_number;
}

describe('a card payment is named after what was sold', () => {
  it('uses the first line item, which is already in the owner\'s language', () => {
    expect(
      describe_({
        invoice_number: 'INV-00066',
        line_items: [{ description: 'בדיקת תוכנית תשלומים (2/2)' }],
      })
    ).toBe('בדיקת תוכנית תשלומים (2/2)');
  });

  it('falls back to the invoice number, which identifies the document in every language', () => {
    expect(describe_({ invoice_number: 'INV-001', line_items: [] })).toBe('INV-001');
    expect(describe_({ invoice_number: 'INV-002', line_items: null })).toBe('INV-002');
    expect(describe_({ invoice_number: 'INV-003' })).toBe('INV-003');
  });

  /*
   * A line item that exists but says nothing is the same as no line item.
   * Whitespace reached the column as a blank row title before this was trimmed.
   */
  it('treats a blank or whitespace line item as no line item', () => {
    expect(describe_({ invoice_number: 'INV-004', line_items: [{ description: '   ' }] })).toBe(
      'INV-004'
    );
    expect(describe_({ invoice_number: 'INV-005', line_items: [{ description: '' }] })).toBe(
      'INV-005'
    );
    expect(describe_({ invoice_number: 'INV-006', line_items: [{ description: null }] })).toBe(
      'INV-006'
    );
  });

  /* Never the empty string: `description` is typed as required on the row, and
     `moneyItems` reaches a row's title through `??`, which falls through null
     but NOT through '' — so an empty answer would be accepted as the title and
     render a blank line. */
  it('never answers with an empty string', () => {
    expect(describe_({ invoice_number: 'INV-007', line_items: [{ description: ' ' }] })).not.toBe(
      ''
    );
  });
});

describe('neither call site has drifted back to a sentence', () => {
  it('writes the description through the helper at both sites', () => {
    const calls = ROUTE.match(/description: invoicePaymentDescription\(platformInvoice\)/g) ?? [];

    /* Two: `invoice.paid` and `checkout.session.completed`. They were one
       copy-pasted template apart, which is how both came to say the same wrong
       thing, so both are pinned. */
    expect(calls).toHaveLength(2);
  });

  it('writes no English sentence about an invoice into the row', () => {
    /* The exact template that was there, reconstructed rather than approximated
       so this cannot pass on a near miss. */
    expect(ROUTE).not.toMatch(/description: `Payment for invoice \$\{/);
  });

  it('keeps the helper reading the line item before the number', () => {
    const helper = ROUTE.slice(
      ROUTE.indexOf('function invoicePaymentDescription'),
      ROUTE.indexOf('async function accountOwns')
    );

    expect(helper).toContain('line_items?.[0]?.description?.trim()');
    expect(helper).toContain('invoice.invoice_number');
    /* `||`, not `??`: an empty line item must fall through to the number, and
       `??` would keep the empty string. */
    expect(helper).toMatch(/return sold \|\| invoice\.invoice_number/);
  });
});
