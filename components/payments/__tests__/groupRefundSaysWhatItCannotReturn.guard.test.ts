/**
 * A booking refund never claims money it cannot return.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT SAID
 *
 * A ₪800 quote, the deposit paid by card and the final milestone in cash, opened
 * its refund dialog on:
 *
 *     "This booking has 2 payments. All of them will be refunded in full —
 *      ₪400.00 in total."
 *
 * Each half is true alone; together they are a lie. ₪400 is ONE of the two
 * payments. The cash ₪400 cannot go back through Stripe — it has to be handed
 * over the way it arrived — so it was dropped from the figure while the
 * sentence went on saying "all of them". An owner reads that as ₪800 on its way
 * to a client who will receive ₪400.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE CAUSE IS WORTH MORE THAN THE SYMPTOM
 *
 * The endpoint had reported `blocked_count` since it was written, with a comment
 * saying it exists "so a dialog offering everything can say honestly that some
 * of it will not come back". The dialog never read it.
 *
 * So both ends are asserted: that the server sends enough to be honest with,
 * and that the dialog spends it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { dictionarySource } from '@/tests/helpers/dictionarySource';

const root = process.cwd();
const read = (file: string) => readFileSync(join(root, file), 'utf8');

const route = read('app/api/payments/refunds/route.ts');
const modal = read('components/payments/RefundModal.tsx');
const copy = dictionarySource();

describe('the endpoint reports what it is holding back', () => {
  it('sends the blocked amount, not only the count', () => {
    // "One payment is excluded" does not say how much is still theirs.
    expect(route).toMatch(/blocked_remaining: sumRemaining\(blocked\)/);
  });

  it('names how that money arrived', () => {
    /*
     * "Paid outside Stripe — cash, a transfer or a cheque" asks the owner to
     * work out which of three it was about their own booking. The transaction
     * knows it was cash.
     */
    expect(route).toMatch(/blocked_methods: blockedMethods/);
  });

  it('counts as blocked only money that is still held', () => {
    /*
     * ─────────────────────────────────────────────────────────────────────
     * THE SECOND-ORDER BUG, CAUSED BY THE FIRST FIX.
     *
     * A payment already refunded in full is unrefundable AND has nothing
     * left. Counting it as "blocked" produced:
     *
     *   "Only ₪400.00 will be returned here. The remaining ₪0.00 must be
     *    refunded from their payment row."
     *
     * — pointing the owner at money that does not exist, about a refund they
     * had just made themselves. `refundGroup` already takes this view: a leg
     * with nothing remaining is skipped, not failed.
     * ─────────────────────────────────────────────────────────────────────
     */
    expect(route).toMatch(/!v\.refundable && \(v\.remaining \?\? 0\) > 0/);
  });

  it('reports how many payments will actually come back', () => {
    // Different from how many exist, the moment one has been refunded.
    expect(route).toMatch(/refundable_count: refundable\.length/);
  });

  it('separates money taken outside Stripe from money with no charge reference', () => {
    /*
     * Different problems, different words. Cash is handed back and recorded; a
     * Stripe payment whose reference was never written is a data fault, and
     * telling that owner to hand over cash sends them after money that does
     * not exist.
     */
    expect(route).toMatch(/blocked_manual_remaining/);
  });
});

describe('the fee warning, on a booking refund as well as a single one', () => {
  it('is sent from the group branch too', () => {
    /*
     * Stripe keeps its processing fee when money goes back, so a ₪400 refund
     * leaves the business $5.40 down. The single-payment branch always said
     * so; refunding the SAME payment from the booking said nothing, so whether
     * an owner was warned depended on which button they opened.
     */
    expect(route).toMatch(/processor_fee: groupFee/);
  });

  it('counts only the payments actually being returned', () => {
    // A blocked payment costs nothing, because nothing goes back through it.
    expect(route).toMatch(/const refundableIds = resolved\.transactionIds\.filter/);
  });

  it('refuses to add fees in different currencies', () => {
    /*
     * Stripe charges the fee in the settlement currency, which need not match
     * the payment's, and this platform has no FX rate anywhere. $5.40 + €3.10
     * is a number true of nothing, so mixed currencies say nothing at all.
     */
    expect(route).toMatch(/feeCurrencies\.size === 1/);
  });
});

describe('the dialog spends what it is given', () => {
  it('reads the blocked figures', () => {
    expect(modal).toMatch(/data\.blocked_count === 'number' && data\.blocked_count > 0/);
    expect(modal).toMatch(/amount: Number\(data\.blocked_remaining \?\? 0\)/);
  });

  it('names the method only when there is exactly one, covering all of it', () => {
    // Two blocked payments by different methods have no single honest answer.
    expect(modal).toMatch(/methods\.length === 1 &&/);
    expect(modal).toMatch(
      /Number\(data\.blocked_manual_remaining \?\? 0\) === Number\(data\.blocked_remaining \?\? 0\)/
    );
  });

  it('counts the payments coming back, not every one ever taken', () => {
    expect(modal).toMatch(/'\{count\}', String\(refundableCount \?\? paymentCount\)/);
  });

  it('delegates WHICH sentence to the one place that can be enumerated', () => {
    /*
     * ─────────────────────────────────────────────────────────────────────
     * THE ONE THAT MATTERS.
     *
     * This choice has been wrong twice, both times as correct code making a
     * wrong decision inline in JSX, where checking it meant reading the whole
     * expression and imagining the data. `groupNoticeVariant` is a pure
     * function with its own enumerated tests — including the ten-stage
     * proposal, which is the case nobody checks by hand.
     *
     * Asserted here so the next edit extends those rules rather than quietly
     * reintroducing a second copy of them in the markup.
     * ─────────────────────────────────────────────────────────────────────
     */
    expect(modal).toMatch(/const noticeVariant = groupNoticeVariant\(\{/);
    expect(modal).toMatch(/\{isGroup && noticeVariant && \(/);

    /* And the branch itself only picks a string from the variant — no second
       opinion about blocked money or counts living in the markup. */
    const notice = modal.slice(modal.indexOf('{isGroup && noticeVariant && ('));

    expect(notice.slice(0, 700)).toMatch(/noticeVariant === 'manual'/);
    expect(notice.slice(0, 700)).toMatch(/noticeVariant === 'partial'/);
    expect(notice.slice(0, 700)).not.toMatch(/blocked\.amount|refundableCount >/);
  });
});

describe('a group refund offers a way to return part of it', () => {
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * THE DEAD END THIS CLOSES.
   *
   * A partial refund applies to one payment: the route refuses an amount with
   * `scope: 'all'` on purpose, because no split of an arbitrary sum across
   * several charges matches what the client sees on their statement. The dialog
   * honoured that by hiding the partial controls for any booking with more than
   * one payment and advising the owner to find the payment row themselves.
   *
   * Which broke the case the feature exists for. A client asked for $40 of a
   * booking paid in two $40 installments, the agent recommended exactly $40,
   * the card offered "a different amount", and the dialog that opened could
   * only offer $80. The owner could not grant what had been asked for.
   *
   * Both ends again: the server has to name the payments, and the dialog has to
   * let one be chosen and then refund against THAT id.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it('names the payments, not just how many there are', () => {
    // `payment_count` alone is a dialog that knows there are two and cannot
    // address either.
    expect(route).toMatch(/^\s*payments,$/m);
    expect(route).toMatch(/const payments = refundableIds/);
  });

  it('offers only the refundable ones', () => {
    // A blocked payment is already described by `blocked_count`. Listing it as
    // choosable offers a route that ends in a refusal.
    expect(route).toMatch(/const payments = refundableIds\s*\n\s*\.map/);
  });

  it('lets the dialog leave the group case by picking one', () => {
    // Without `&& !chosenPayment` the partial box stays hidden however the
    // owner answers the picker, and the whole control is decoration.
    expect(modal).toMatch(/const isGroup = paymentCount > 1 && !chosenPayment/);
  });

  it('refunds the payment that was picked, not the booking', () => {
    /*
     * The failure this prevents is the quiet one: the picker works, the amount
     * is accepted, and the POST still sends `booking_id`. The route then
     * resolves the whole group again, refuses the amount, and the owner is
     * told their partial refund is not allowed by a dialog that just offered
     * it to them.
     */
    expect(modal).toMatch(/transaction_id: chosenPayment\?\.id \?\? transactionId/);
    expect(modal).toMatch(/chosenPayment \|\| transactionId \|\| invoiceId \? undefined : bookingId/);
  });

  it('caps a partial at the chosen payment, not at the group total', () => {
    // `serverRemaining` is the sum of every payment. Left as the ceiling, the
    // dialog would accept $80 against a $40 charge and the route would refuse
    // it after the owner pressed the button.
    expect(modal).toMatch(/chosenPayment\s*\n?\s*\?\s*chosenPayment\.remaining/);
  });

  it('gives each payment something that tells it apart', () => {
    /*
     * Amount, method and date are not enough and this is not hypothetical: the
     * booking this was built for has two payments of $40.00, both by card, both
     * on 2 December, two minutes apart, with no installment number recorded on
     * either. The picker rendered the same row twice and asked the owner to
     * choose between them.
     *
     * The invoice number is the field that always differs, and the one the
     * owner has already read in their own invoice list. `RefundPanel` carries
     * it in the client's list for exactly this reason.
     */
    expect(route).toMatch(/invoice_number:/);
    expect(modal).toMatch(/payment\.invoice_number/);
    /*
     * AND IT REACHES THE ROW ISOLATED.
     *
     * The row now opens with "תשלום 1 מתוך 2" before the invoice number, so
     * the segment before this one ends in a digit. Under RTL the bidi
     * algorithm pulls that trailing digit into the Latin run and the row reads
     * "מתוך INV-000612" — an invoice number with a digit it does not have, and
     * no count. Seen live on the money page on 2026-12-08, the day the
     * instalment label was added.
     *
     * Pinned here because the isolate looks like noise to anyone tidying this
     * expression, and deleting it brings the bug straight back.
     */
    expect(modal).toMatch(/\\u2068\$\{payment\.invoice_number\}\\u2069/);
  });

  it('shows the clock only when the day cannot separate two payments', () => {
    // A timestamp on every row is noise; on two rows taken minutes apart it is
    // the whole difference between them.
    expect(modal).toMatch(/const sameDayCollision =/);
    expect(modal).toMatch(/sameDayCollision\s*\n?\s*\?\s*\(\{ hour: '2-digit', minute: '2-digit' \}/);
  });

  it('adds no React hook below the dialog early return', () => {
    /*
     * ── A RULE THIS FILE STATES IN PROSE AND NOTHING ENFORCED ────────────────
     *
     * `RefundModal` returns null when closed, and a closed render is a
     * supported state. A hook placed after that return is skipped on a closed
     * render and called on an open one, so the first reopen throws "rendered
     * more hooks than during the previous render" and takes the page with it.
     *
     * The component carries the warning in capitals above the return. It was
     * still broken by a `useMemo` added for the payment picker, because a
     * comment cannot fail a build. This can.
     *
     * Matches call syntax only, so prose naming a hook in backticks is fine.
     */
    const belowReturn = modal.slice(modal.indexOf('if (!isOpen) return null;'));
    expect(belowReturn).not.toMatch(/\buse[A-Z]\w*\(/);
  });

  it('forgets the choice when the dialog closes', () => {
    // A closed render is a supported state here, so a payment picked for one
    // booking would still be selected when it reopens on another — and this is
    // the id the money is sent against.
    /* Generous window: the reset block carries long notes about why each flag
       is in it, and this guard must fail for a missing reset, never for a
       paragraph added above one. */
    const reset = modal.slice(modal.indexOf('if (!isOpen) {'));
    /*
     * Either form of reset, because the destination changed and the invariant
     * did not.
     *
     * This demanded `setChosenPaymentId(null)` exactly. The client now picks
     * the charge themselves in the portal and the card carries that answer in,
     * so closing returns the field to `prefillPaymentId ?? null` — the client's
     * own choice — rather than to nothing. Reopening on the same request has to
     * show what they asked for again.
     *
     * What this guard is for is unaffected: `prefillPaymentId` is a PROP, so it
     * is the new booking's value on the next open, and an ad-hoc pick the owner
     * made about one booking still cannot survive into another. A reset that
     * vanished altogether would still fail here.
     */
    expect(reset.slice(0, 3000)).toMatch(
      /setChosenPaymentId\((null|prefillPaymentId \?\? null)\)/
    );
  });
});

describe('the copy exists in every language', () => {
  it.each([
    'payments.refund.group_notice_manual',
    'payments.refund.group_notice_partial',
    /* The label over the payment picker, which is the way OUT of the group
       case. A missing key here renders a dotted string where the offer to
       refund part of one payment should be, and the owner reads the dialog as
       all-or-nothing again. */
    'payments.refund.pick_payment',
  ])(
    '%s is translated three times',
    key => {
      /*
       * A missing key renders as the key. In a refund dialog that puts a raw
       * dotted string where the sentence about the missing money should be —
       * worse than the bug it replaces.
       */
      expect(copy.split(`'${key}':`).length - 1).toBe(3);
    }
  );

  it('carries no placeholder the dialog does not fill', () => {
    /*
     * Every one of these sentences once carried figures — what is returned,
     * what is held back, the method it arrived by — and they were removed:
     * the amount is already the largest thing on the dialog and sits on the
     * button that returns it, so prose repeating it gave the owner two numbers
     * to reconcile instead of one fact to read.
     *
     * `{count}` is the only placeholder the dialog still fills. Any other left
     * in a string renders as literal braces inside a refund warning.
     */
    for (const line of copy.split('\n')) {
      if (!line.includes('payments.refund.group_notice')) continue;

      for (const stale of ['{amount}', '{blocked}', '{method}']) {
        expect(line).not.toContain(stale);
      }
    }
  });

  it('uses a count only where a count cannot be one', () => {
    /*
     * "This returns all 1 payments in full" is the sentence this prevents. The
     * unqualified notice is the only one carrying `{count}`, and
     * `groupNoticeVariant` only returns it above 1.
     */
    for (const line of copy.split('\n')) {
      if (line.includes('group_notice_partial') || line.includes('group_notice_manual')) {
        expect(line).not.toContain('{count}');
      }
    }
  });
});
