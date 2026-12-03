/**
 * @jest-environment jsdom
 *
 * Every field on the refund form is the client's to fill.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT WAS WRONG WITH THE DEFAULTS
 *
 * Two of the three answers used to be supplied by the form itself:
 *
 *   · `reason` arrived pre-selected as "I cancelled". That is a claim about why
 *     somebody wants their money back, made on their behalf before they had
 *     said anything, and the owner read it as the client's own words.
 *   · the amount fell back to the whole refundable sum when the box was left
 *     empty, with the maximum shown as a greyed placeholder — so a client who
 *     never typed a figure still asked for all of it, and the request looked
 *     deliberate.
 *
 * A refund is a dispute about money. A guessed answer is the worst kind of
 * default here, because it looks like an answer rather than an omission.
 *
 * So the form now asks for all three, says `required` beside each one, and
 * keeps the button inert until they are answered.
 */

import fs from 'fs';
import path from 'path';

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';

import { RefundPanel, type RefundableBooking } from '@/components/public/RefundPanel';

/** The copy keys this form uses, echoed so assertions read as English. */
const COPY: Record<string, string> = {
  'refund.required': 'required',
  'refund.how_much': 'How much?',
  'refund.why': 'Why?',
  'refund.note': 'Tell us a bit more',
  'refund.submit': 'Send the request',
  'refund.up_to': 'up to {amount}',
  'refund.reason.cancelled_by_client': 'I cancelled',
  'refund.reason.service_not_delivered': 'I did not get the service',
  'refund.reason.duplicate_payment': 'I was charged twice',
  'refund.reason.no_show': 'I did not attend',
  'refund.reason.goodwill': 'Something else',
  /* The payment picker. `t` here falls back to the KEY on a miss, so a key
     left out of this map renders as "refund.any_payment" and the queries
     below would look for text that is never on screen. */
  'refund.paid_in_parts': 'You paid this in {count} payments',
  'refund.paid_this': 'This is what you paid',
  'refund.any_payment': 'Any of them',
  'refund.any_payment_hint': 'we will pick one',
  'refund.by_hand': 'By hand',
  'refund.method.card': 'card',
  'refund.method.cash': 'cash',
  'refund.across_payments': 'across {count} payments',
  /* Without these two, `t` falls back to the key and the "nothing matches"
     assertion below passes whether the message is on screen or not. */
  'refund.search': 'Search by name, amount or invoice',
  'refund.no_match': 'Nothing matches that.',
};

const t = (key: string) => COPY[key] ?? key;

/* One booking, so the panel auto-selects it and the fields render at once. */
const booking: RefundableBooking = {
  bookingId: 'bk-1',
  title: 'Coaching session',
  startTime: '2026-11-20T09:00:00Z',
  refundable: 400,
  currency: 'USD',
  paid: 400,
  paidAt: '2026-11-10T09:00:00Z',
  requestedAt: null,
  invoiceNumber: 'INV-00042',
};

const panel = () =>
  render(<RefundPanel token="tok" bookings={[booking]} locale="en" t={t} />);

const sendButton = () => screen.getByRole('button', { name: 'Send the request' });
const amountBox = () => document.querySelector('input[type="number"]') as HTMLInputElement;
const noteBox = () => document.querySelector('textarea') as HTMLTextAreaElement;

const fillAmount = (value: string) => fireEvent.change(amountBox(), { target: { value } });
const fillNote = (value: string) => fireEvent.change(noteBox(), { target: { value } });
const pickReason = () => fireEvent.click(screen.getByRole('button', { name: 'I cancelled' }));

describe('nothing is answered for the client', () => {
  it('pre-selects no reason', () => {
    panel();

    const pressed = screen
      .getAllByRole('button')
      .filter(b => b.getAttribute('aria-pressed') === 'true');

    expect(pressed).toHaveLength(0);
  });

  it('puts no figure, and no placeholder figure, in the amount box', () => {
    panel();

    expect(amountBox().value).toBe('');
    /* A greyed "400" reads as a value already there, which is exactly how the
       silent fallback to the full amount went unnoticed. */
    expect(amountBox().getAttribute('placeholder')).toBeNull();
  });

  it('starts with the request unsendable', () => {
    panel();
    expect(sendButton()).toBeDisabled();
  });
});

describe('the form says which fields it needs', () => {
  it('shows an asterisk on all three', () => {
    panel();

    const stars = Array.from(document.querySelectorAll('span[aria-hidden="true"]')).filter(
      el => el.textContent?.trim() === '*'
    );

    expect(stars).toHaveLength(3);
  });

  it('paints it with the danger token, not a literal red', () => {
    /*
     * Asserted against the SOURCE, because jsdom discards `var(--ap-danger)`
     * when React sets it on the style property: the colour never reaches the
     * DOM at all, so a rendered assertion would pass on no colour whatsoever.
     *
     * The token rather than a hex so the mark follows the portal's theme, the
     * way every other red on this panel already does.
     */
    const source = fs.readFileSync(
      path.join(process.cwd(), 'components/public/RefundPanel.tsx'),
      'utf8'
    );
    const marker = source.slice(source.indexOf('function Required('));

    expect(marker.slice(0, 600)).toContain("color: 'var(--ap-danger)'");
  });

  it('hides the asterisk from screen readers and gives them the word instead', () => {
    panel();

    /* An asterisk alone is a shape with no name: read aloud it is "star", or
       nothing, and the field sounds optional. */
    expect(screen.getAllByText('required')).toHaveLength(3);
    screen
      .getAllByText('required')
      .forEach(word => expect(word).toHaveClass('sr-only'));
  });

  it('marks the amount and the note required to assistive tech too', () => {
    panel();

    expect(amountBox()).toBeRequired();
    expect(noteBox()).toBeRequired();
  });

  it('marks the reason group required, since buttons carry no required state', () => {
    panel();

    const group = screen.getByText('Why?').closest('fieldset');
    expect(group).toHaveAttribute('aria-required', 'true');
  });
});

describe('the button opens only when every question is answered', () => {
  it.each([
    ['only the amount', () => fillAmount('100')],
    ['only the reason', () => pickReason()],
    ['only the note', () => fillNote('The session never happened.')],
    ['amount and reason, no note', () => { fillAmount('100'); pickReason(); }],
    ['amount and note, no reason', () => { fillAmount('100'); fillNote('Because.'); }],
    ['reason and note, no amount', () => { pickReason(); fillNote('Because.'); }],
  ])('stays disabled with %s', (_label, fill) => {
    panel();
    fill();

    expect(sendButton()).toBeDisabled();
  });

  it('enables once all three are answered', () => {
    panel();

    fillAmount('100');
    pickReason();
    fillNote('The session never happened.');

    expect(sendButton()).toBeEnabled();
  });
});

describe('the amount is still bounded by what is refundable', () => {
  it('refuses more than was paid, even with everything else answered', () => {
    panel();

    fillAmount('401');
    pickReason();
    fillNote('Because.');

    expect(sendButton()).toBeDisabled();
  });

  it('refuses zero', () => {
    panel();

    fillAmount('0');
    pickReason();
    fillNote('Because.');

    expect(sendButton()).toBeDisabled();
  });

  it('moves by whole units on the arrows, while still taking a part unit typed', () => {
    panel();

    /* `0.01` made the up/down arrows change the figure by a CENT, so going
       from 50 to 20 took thirty presses. `any` leaves the arrows on their
       default step of one and lifts the step constraint, so 49.50 is still a
       valid amount — which `step="1"` would have rejected. */
    expect(amountBox()).toHaveAttribute('step', 'any');

    fillAmount('49.50');
    pickReason();
    fillNote('Half of it.');

    expect(sendButton()).toBeEnabled();
  });

  it('accepts the full refundable amount when it is actually typed', () => {
    panel();

    fillAmount('400');
    pickReason();
    fillNote('Because.');

    expect(sendButton()).toBeEnabled();
  });
});

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * CHOOSING ONE PAYMENT OUT OF A BOOKING
 *
 * The booking is still the question; this refines it. It exists for the client
 * who paid a deposit by card and a balance in cash and wants the deposit back:
 * before it, they could only name the booking and the business had to phone and
 * ask which half they meant.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const split: RefundableBooking = {
  ...booking,
  refundable: 800,
  paid: 800,
  paymentRows: [
    {
      transactionId: 'tx-deposit',
      refundable: 200,
      paid: 200,
      currency: 'USD',
      method: 'card',
      paidAt: '2026-11-10T09:00:00Z',
      invoiceNumber: 'INV-00031',
      viaProcessor: true,
    },
    {
      transactionId: 'tx-balance',
      refundable: 600,
      paid: 600,
      currency: 'USD',
      method: 'cash',
      paidAt: '2026-11-26T09:00:00Z',
      invoiceNumber: 'INV-00034',
      viaProcessor: false,
    },
  ],
};

const splitPanel = () =>
  render(<RefundPanel token="tok" bookings={[split]} locale="en" t={t} />);

describe('which payment', () => {
  it('still shows the single payment, without asking anything', () => {
    /*
     * ── THE INCONSISTENCY THIS CLOSES ────────────────────────────────────────
     *
     * The list used to render from two payments up, so a one-payment booking
     * showed its amount and invoice inline on the row while a two-payment one
     * showed them nested beneath. The same fact in two places, and the client
     * had to work out which kind of row they were reading.
     *
     * So the payment is always listed. With one there is nothing to choose, so
     * no "Any of them" appears and the row stands selected without a press.
     */
    const single: RefundableBooking = {
      ...booking,
      paymentRows: [
        {
          transactionId: 'tx-only',
          refundable: 400,
          paid: 400,
          currency: 'USD',
          method: 'card',
          paidAt: '2026-11-10T09:00:00Z',
          invoiceNumber: 'INV-00042',
          viaProcessor: true,
        },
      ],
    };

    render(<RefundPanel token="tok" bookings={[single]} locale="en" t={t} />);

    expect(screen.getByText('This is what you paid')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Any of them/ })).toBeNull();

    const row = screen.getByRole('button', { name: /INV-00042/ });
    expect(row.getAttribute('aria-pressed')).toBe('true');
  });

  it('asks nothing extra when the payments are not known', () => {
    // No rows in the payload at all — an older route during a deploy. The form
    // behaves exactly as it did before any of this existed.
    panel();

    expect(screen.queryByText('This is what you paid')).toBeNull();
    expect(screen.queryByRole('button', { name: /Any of them/ })).toBeNull();
  });

  it('defaults to any of them, so nobody is forced to answer', () => {
    /*
     * A client who paid two equal installments has no more idea which one than
     * the business does. Forcing the choice there moves the shrug rather than
     * resolving it, so the default stands and the cap is the booking's total.
     */
    splitPanel();

    const any = screen.getByRole('button', { name: /Any of them/ });
    expect(any.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('up to $800.00')).toBeTruthy();
  });

  it('drops the cap to the payment once one is picked', () => {
    /*
     * The failure this prevents is the quiet one: the client picks the $200
     * deposit, asks for $800 because the form still said they could, and the
     * route refuses it after they press send. The server applies the same
     * rule, so the two cannot disagree.
     */
    splitPanel();

    fireEvent.click(screen.getByRole('button', { name: /INV-00031/ }));

    expect(screen.getByText('up to $200.00')).toBeTruthy();

    fillAmount('800');
    pickReason();
    fillNote('The deposit, please.');
    expect(sendButton()).toBeDisabled();

    fillAmount('200');
    expect(sendButton()).toBeEnabled();
  });

  it('names every invoice on the row, not one of them and not none', () => {
    /*
     * Three attempts at this line, and the first two were wrong.
     *
     * It printed ONE number — whichever the query returned first — beside the
     * date of a different payment, describing a pairing that never existed.
     * Then it printed NONE on a staged booking, which left the list showing an
     * invoice on some rows and nothing on others, and threw away the thing the
     * client actually has in their email.
     *
     * The amount still says how many payments there are; the meta line says
     * which invoices they were.
     */
    splitPanel();

    expect(screen.getByText(/across 2 payments/)).toBeTruthy();
    /*
     * Each number in its OWN element, which is the fourth attempt at this line.
     *
     * The history above stops one step short. The numbers are still all shown
     * — the promise of this test is intact — but they are no longer joined into
     * one meta string. The client now picks which charge they want back, so
     * every payment is its own row and carries its own invoice number beside
     * the amount and date it belongs to.
     *
     * So the old `/INV-00031, INV-00034/` could never match again: it was
     * looking for a comma that only existed while the numbers shared a line.
     * Matched one at a time, which is also the stronger assertion — a joined
     * string would pass a regex for either number, a per-row lookup would not.
     */
    expect(screen.getByText('INV-00031')).toBeTruthy();
    expect(screen.getByText('INV-00034')).toBeTruthy();
  });

  it('gives a long plan one row per payment, each with its own invoice', () => {
    // A twelve-period plan would otherwise turn one row into four lines.
    const many: RefundableBooking = {
      ...split,
      paymentRows: [1, 2, 3, 4].map(n => ({
        transactionId: `tx-${n}`,
        refundable: 25,
        paid: 25,
        currency: 'USD',
        method: 'card',
        paidAt: `2026-11-0${n}T09:00:00Z`,
        invoiceNumber: `INV-0010${n}`,
        viaProcessor: true,
      })),
    };

    render(<RefundPanel token="tok" bookings={[many]} locale="en" t={t} />);

    /*
     * Every number, not the first two and a tally.
     *
     * This expected `INV-00101, INV-00102 +2` — a capped list, which is what a
     * single shared meta line needed to stay one line long. The capping is gone
     * because the line is gone: the client picks a charge, so each payment is
     * its own row and nothing has to be truncated to fit.
     *
     * All four asserted rather than a sample. The old `+2` was a count of the
     * numbers it had DROPPED, and a client cannot pick a charge it was not
     * shown — so "none of them is missing" is the thing worth guarding here.
     */
    for (const number of ['INV-00101', 'INV-00102', 'INV-00103', 'INV-00104']) {
      expect(screen.getByText(number)).toBeTruthy();
    }
  });

  it('still finds a booking by an invoice number the row no longer prints', () => {
    /*
     * The search placeholder promises invoices, and the filter only ever read
     * the one field. On a staged booking that made exactly one of its numbers
     * findable, arbitrarily chosen — and now that the row prints a count
     * instead, a client typing the number from their email would have got
     * "Nothing matches that."
     *
     * The box appears from six bookings (`FILTER_FROM`), so the list is padded
     * to that. The split booking is found by its SECOND invoice, which was
     * never the one the row could have printed.
     */
    const filler = Array.from({ length: 4 }, (_, i) => ({
      ...booking,
      bookingId: `bk-filler-${i}`,
      title: `Other thing ${i}`,
      invoiceNumber: `INV-9000${i}`,
    }));

    render(
      <RefundPanel token="tok" bookings={[...filler, booking, split]} locale="en" t={t} />
    );

    const search = document.querySelector('input[type="search"]') as HTMLInputElement;
    expect(search).toBeTruthy();

    fireEvent.change(search, { target: { value: 'INV-00034' } });

    expect(screen.queryByText(/Nothing matches/)).toBeNull();
    expect(screen.queryByText('Other thing 0')).toBeNull();
    expect(screen.getByText(/2 payments/)).toBeTruthy();
  });

  it('says which money has to be handed back', () => {
    // The whole reason the choice is worth offering: a card payment returns in
    // a click and cash does not, and only the client knows which they want.
    splitPanel();

    expect(screen.getByText('By hand')).toBeTruthy();
  });

  it('clears a typed figure when the payment changes', () => {
    // $600 is valid against the balance and an over-ask against the deposit.
    // Carrying it across would leave the send button live on a figure the
    // route will refuse.
    splitPanel();

    fireEvent.click(screen.getByRole('button', { name: /INV-00034/ }));
    fillAmount('600');
    expect(amountBox().value).toBe('600');

    fireEvent.click(screen.getByRole('button', { name: /INV-00031/ }));
    expect(amountBox().value).toBe('');
  });
});
