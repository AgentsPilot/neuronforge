/**
 * @jest-environment jsdom
 */

/**
 * The promoted refund row carries its own three answers.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT WENT WRONG
 *
 * `refundDecisions` was extracted from the list row for exactly one reason,
 * and its own comment says so: "These lived only in the per-item list. The
 * LEAD row — the promoted one, drawn with the reply box, and the only row most
 * owners ever see because the rest stay folded — rendered the generic action
 * instead."
 *
 * The extraction happened. The second call site did not. So the function that
 * exists to fix the lead row was never called from it, and a refund request
 * arriving as the most urgent thing showed the client, the amount, the AI
 * assessment and a reply box — and no way to refund, return a different
 * amount, or decline. The only route to those buttons was to expand "and 2
 * more waiting" and answer it from the folded list underneath.
 *
 * Reported twice from a live account with that card on screen.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS ASSERTS ON A CONTAINER AND NOT A COUNT
 *
 * The fold is `hidden`, not unmounted (see the note in the clear-row suite),
 * so the LIST's buttons are in the DOM whether or not anybody has expanded it.
 * A test asking "is there a decline button on screen" passes against the
 * broken card. The question has to be asked of the promoted row itself, so
 * each assertion is scoped to the action row that holds "open the client" —
 * a control only the lead has.
 */

import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { NeedsYouCard, type GapView } from '../NeedsYouCard';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
/*
 * The REAL English dictionary, because `say()` reads the answer differently.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * This returned the key for every lookup, and the assertions below matched
 * those keys. That worked while the promoted row rendered `t(key)` straight
 * into the DOM, so a missing-or-not dictionary made no difference to the test.
 *
 * The card is drawn by `needsYouPresenter` now, and its `sayWith(t)` helper
 * treats `t(k) === k` as "no such key" and returns the English fallback
 * instead. So a key-returning mock made the card render `Decline` while this
 * suite looked for `gaps.refund.decline` — the one string it could never find.
 *
 * Resolving the real dictionary removes the ambiguity in both directions: a key
 * that exists renders its copy, and one that does not still falls through to
 * itself and fails loudly.
 * ─────────────────────────────────────────────────────────────────────────────
 */
jest.mock('@/lib/business-os/LanguageContext', () => {
  const { en } = require('@/lib/business-os/translations/en');

  return {
    useLanguage: () => ({
      t: (key: string, vars?: Record<string, string | number>) => {
        let text: string = en[key] ?? key;
        if (vars) {
          for (const [name, value] of Object.entries(vars)) {
            text = text.replace(new RegExp(`\\{${name}\\}`, 'g'), String(value));
          }
        }
        return text;
      },
      isRTL: false,
      /* The card formats dates through this; the legacy markup did not, so the
         mocks never carried it and the new path threw "timeZoneOptions is not a
         function". Identity is right for a test: it adds a timeZone to the
         options in real use, and these assertions are about copy, not clocks. */
      timeZoneOptions: (options: Intl.DateTimeFormatOptions = {}) => options,
      language: 'en',
      formatCurrency: (n: number) => String(n),
    }),
  };
});
jest.mock('@/components/payments/RefundModal', () => ({ RefundModal: () => null }));
jest.mock('../ExtendQuoteDialog', () => ({ ExtendQuoteDialog: () => null }));

/** The live row this was reported from: assessed, 40 USD still returnable. */
const refundAsked = (): GapView => ({
  id: 'refund_requested',
  action: 'refund',
  count: 1,
  items: [
    {
      contactId: '11111111-1111-1111-1111-111111111111',
      name: 'Tal Omer',
      entityId: '22222222-2222-2222-2222-222222222222',
      requestId: '33333333-3333-3333-3333-333333333333',
      amount: 40,
      currency: 'USD',
      refundRecommendation: 'refund_partial',
      refundRecommendedAmount: 40,
      refundReasoning:
        'A payment was found and there is still 40 USD left to return.',
      refundClientDraft: 'I’m sorry you couldn’t make it.',
      refundableAmount: 40,
      /* One payment behind the booking and no live plan: the two conditions
         `canApproveInOneClick` adds beyond "the agent named a figure". With
         either missing the one-click button is deliberately withheld and the
         dialog asks instead, so a fixture without them tests the wrong card. */
      refundPaymentsCount: 1,
      planLive: false,
      refundViaProcessor: true,
      since: new Date().toISOString(),
    } as GapView['items'][number],
  ],
});

/** The lead's action row, found through the one control only it renders. */
function leadActions(): HTMLElement {
  /*
   * THE FIRST ONE, because there are two now and both are meant to be there.
   *
   * This used `getByText`, which throws on more than one match. The list row
   * has since been given its own door to the client — deliberately, so the
   * promoted position and the row position cannot drift apart — and a gap with
   * one item renders that item promoted AND in the list, so the key appears
   * twice.
   *
   * The promoted row is rendered first, so index 0 is it. Scoping by position
   * rather than loosening the query keeps the rest of this suite honest: every
   * assertion below is about the PROMOTED row specifically, and a door that
   * went missing from it would still fail here.
   */
  const doors = screen.getAllByText('Open the client');
  const row = doors[0]?.closest('div');
  if (!row) throw new Error('the promoted row has no action row');
  return row as HTMLElement;
}

describe('a refund request promoted to the top of the card', () => {
  it('offers the decision on the row that asks for it', () => {
    render(<NeedsYouCard gaps={[refundAsked()]} />);

    const actions = leadActions();

    /*
     * All three, because the bug was not "a button is missing" — it was that
     * the whole decision lived somewhere else. Returning the money, returning
     * a different amount, and saying no are one answer with three shapes, and
     * an owner offered any two of them is still being steered.
     */
    expect(within(actions).getByText('Decline')).toBeTruthy();
    expect(within(actions).getByText('A different amount')).toBeTruthy();
    /* The one-click approve carries its figure, so it is matched loosely:
       its label is built from the amount, not from a bare key. */
    expect(within(actions).getByText(/^(Refund|Mark) /)).toBeTruthy();
  });

  it('still opens the client and the booking from the same row', () => {
    render(<NeedsYouCard gaps={[refundAsked()]} />);

    /* The decisions were inserted beside these, so a mistake in that insert
       shows up here as something displaced rather than as a silent pass. */
    const actions = leadActions();
    expect(within(actions).getByText('Open the client')).toBeTruthy();
    expect(actions.querySelectorAll('button').length).toBeGreaterThanOrEqual(4);
  });

  it('offers nothing of the kind on a row that is not a refund', () => {
    /* The guard cuts both ways: `refundDecisions` is gated on the gap id, and
       a lead row for a reply must not grow refund buttons from this change. */
    render(
      <NeedsYouCard
        gaps={[
          {
            id: 'client_reply_waiting',
            action: 'answer_client',
            count: 1,
            items: [
              {
                contactId: '44444444-4444-4444-4444-444444444444',
                name: 'Dana Levi',
                note: 'They asked to move the time.',
                since: new Date().toISOString(),
                entityId: null,
              } as GapView['items'][number],
            ],
          },
        ]}
      />
    );

    const actions = leadActions();
    expect(within(actions).queryByText('Decline')).toBeNull();
    expect(within(actions).queryByText('A different amount')).toBeNull();
  });

  it('keeps the message to the client out of the button row', async () => {
    /*
     * "Only the buttons" beside the headline. A four-row textarea in that flex
     * row takes its width from its own content, so the box the owner is meant
     * to read and edit would squeeze the sentence naming the client into a
     * narrow column. It renders underneath instead, at the card's width.
     */
    global.fetch = jest.fn(async () =>
      ({ json: async () => ({ success: true, data: { draft: 'I cannot refund this one.' } }) }) as unknown as Response
    ) as unknown as typeof fetch;

    render(<NeedsYouCard gaps={[refundAsked()]} />);

    const actions = leadActions();
    fireEvent.click(within(actions).getByText('Decline'));

    /* The draft arrives, and lands somewhere that is not the button row. */
    await waitFor(() =>
      expect(screen.getAllByDisplayValue('I cannot refund this one.').length).toBeGreaterThan(0)
    );
    expect(within(leadActions()).queryByRole('textbox')).toBeNull();

    /* And the second tap is still required: declining has not been recorded. */
    const posted = (global.fetch as jest.Mock).mock.calls.map(call => String(call[0]));
    expect(posted.some(url => url.includes('/decline-draft'))).toBe(true);
    expect(posted.some(url => url.endsWith('/refund-requests/decide'))).toBe(false);
  });

  it('puts the drafted refusal INTO the reply box, replacing the suggestion', async () => {
    /*
     * ─────────────────────────────────────────────────────────────────────
     * The bug this exists for: the editor seeded once per MOUNT, so the box
     * kept the agent's suggested REPLY — "we can refund 40 USD, or arrange a
     * new time" — while the label above it changed to "what they will be
     * told" and the state behind it held a refusal. The owner would have sent
     * an offer of a refund as their decline.
     *
     * A row with a `subject` is the one that borrows the reply box, so this
     * is the fixture that exercises it; the portal-form case without one
     * keeps its own editor and is covered above.
     * ─────────────────────────────────────────────────────────────────────
     */
    global.fetch = jest.fn(async () =>
      ({ json: async () => ({ success: true, data: { draft: 'I cannot refund this one.' } }) }) as unknown as Response
    ) as unknown as typeof fetch;

    const gap = refundAsked();
    (gap.items[0] as Record<string, unknown>).subject = 'Refund request';
    (gap.items[0] as Record<string, unknown>).refundClientDraft =
      'We can refund 40 USD, or arrange a new time.';

    const { container } = render(<NeedsYouCard gaps={[gap]} />);

    const editor = () =>
      container.querySelector('[contenteditable="true"]') as HTMLElement | null;

    /*
     * Opened first: the reply band is part of the detail, which the new card
     * does not render until the row is expanded. An owner reading or editing
     * what their client will be told has the row open by definition.
     */
    fireEvent.click(
      screen.getAllByText('The money, what the agent thinks, and your reply')[0]
    );

    /* It opens on the agent's reply suggestion. */
    await waitFor(() => expect(editor()?.textContent).toContain('arrange a new time'));

    fireEvent.click(within(leadActions()).getByText('Decline'));

    /* And the refusal replaces it, rather than sitting in state unseen. */
    await waitFor(() => expect(editor()?.textContent).toContain('I cannot refund this one'));
    expect(editor()?.textContent).not.toContain('arrange a new time');
  });

  it('offers one way out, not two', async () => {
    /* The ✕ under the box and a "Cancel" beside the headline did the same
       thing, in two places, for one question. */
    global.fetch = jest.fn(async () =>
      ({ json: async () => ({ success: true, data: { draft: 'No.' } }) }) as unknown as Response
    ) as unknown as typeof fetch;

    render(<NeedsYouCard gaps={[refundAsked()]} />);
    fireEvent.click(within(leadActions()).getByText('Decline'));

    await waitFor(() =>
      expect(screen.queryAllByText('Yes, tell them no').length).toBeGreaterThan(0)
    );
    expect(within(leadActions()).queryByText('common.cancel')).toBeNull();
  });

  it('will not record the decline while the sentence is still being written', async () => {
    /*
     * The second tap sends whatever is in state, and for the few seconds the
     * model takes there is nothing there. An owner tapping twice quickly used
     * to record the decline and tell the client NOTHING — silently, with the
     * row gone from the card and no way to notice.
     */
    let release: (value: unknown) => void = () => {};
    const held = new Promise(resolve => {
      release = resolve;
    });
    global.fetch = jest.fn(async () => {
      await held;
      return { json: async () => ({ success: true, data: { draft: 'No.' } }) } as unknown as Response;
    }) as unknown as typeof fetch;

    render(<NeedsYouCard gaps={[refundAsked()]} />);
    fireEvent.click(within(leadActions()).getByText('Decline'));

    /*
     * Mid-draft: the control says it is working and refuses the press.
     *
     * The words changed, the guarantee did not. The old row printed
     * "Writing something you can edit…" as its own line; the new card marks
     * the secondary busy instead — a spinner in place of its icon, the hint
     * beside it replaced with "working…", `aria-busy` set and the button
     * disabled.
     *
     * `disabled` is the half that matters and it is asserted directly: a
     * second tap during the draft used to record the decline and tell the
     * client nothing. The label is asserted too, so a button that merely
     * went dead without saying why would still fail.
     */
    const working = await screen.findAllByText('working…');
    expect(working.length).toBeGreaterThan(0);
    const confirm = working
      .map(node => node.closest('button'))
      .find(Boolean) as HTMLButtonElement | undefined;
    expect(confirm?.disabled).toBe(true);
    /* Read off the DOM, not via jest-dom: this suite does not import it. */
    expect(confirm?.getAttribute('aria-busy')).toBe('true');

    release(null);

    /* And once the sentence exists, it asks for the second tap. */
    await waitFor(() =>
      expect(screen.queryAllByText('Yes, tell them no').length).toBeGreaterThan(0)
    );
    const posted = (global.fetch as jest.Mock).mock.calls.map(call => String(call[0]));
    expect(posted.some(url => url.endsWith('/refund-requests/decide'))).toBe(false);
  });
});
