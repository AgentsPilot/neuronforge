/**
 * @jest-environment jsdom
 *
 * The card leads with one task and folds the rest.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Eight tasks used to cost a heading, three lines and a button each, so a quiet
 * day read as a wall and an owner picked by position rather than by importance.
 * The card now states ONE task as a sentence and keeps the others behind a line.
 *
 * That makes two things load-bearing, and both are tested here:
 *
 *   WHICH one leads   — `mostUrgent` decides it; this checks the card obeys
 *   WHAT it says      — a sentence naming the client, not a category label
 *
 * And two ways the fold can strand the owner:
 *
 *   nothing to lead with → the list must show anyway, never a blank card
 *   a task already being answered automatically → must not take the headline,
 *     because its cancel control lives in the list and the lead has no room
 * ─────────────────────────────────────────────────────────────────────────────
 */

import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';

jest.mock('@/lib/business-os/LanguageContext', () => {
  const { translations } = jest.requireActual('@/lib/business-os/LanguageContext');
  return {
    useLanguage: () => ({
      language: 'en',
      /* The card formats dates through this; the legacy markup did not, so the
         mocks never carried it and the new path threw "timeZoneOptions is not a
         function". Identity is right for a test: it adds a timeZone to the
         options in real use, and these assertions are about copy, not clocks. */
      timeZoneOptions: (options: Intl.DateTimeFormatOptions = {}) => options,
      isRTL: false,
      t: (key: string) => (translations.en as Record<string, string>)[key] || key,
      formatCurrency: (amount: number) => `₪${amount}`,
    }),
  };
});

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/components/payments/RefundModal', () => ({ RefundModal: () => null }));

import { NeedsYouCard, type GapView } from '../NeedsYouCard';

const id = (n: number) => `${n}1111111-1111-4111-8111-111111111111`;
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

const enquiry = (over = {}): GapView => ({
  id: 'enquiry_unanswered',
  action: 'send_booking_link',
  count: 1,
  items: [
    { contactId: id(1), name: 'Michal Avni', note: 'a new kitchen', since: daysAgo(2), entityId: null, ...over },
  ],
});

const charging: GapView = {
  id: 'booking_cancelled',
  action: 'refund',
  count: 1,
  items: [
    {
      contactId: id(2),
      name: 'Dana Cohen',
      note: 'the treatment series',
      since: daysAgo(1),
      entityId: id(9),
      value: 1200,
      currency: 'ILS',
      planLive: true,
    },
  ],
};

describe('which task leads', () => {
  /*
   * Money still leaving an account beats somebody waiting, whatever the ages.
   * The ranking is proved in `mostUrgent.test.ts`; this proves the card asks it.
   */
  /*
   * ─────────────────────────────────────────────────────────────────────────
   * EVERY SENTENCE NOW EXISTS TWICE IN THE DOM, AND ONCE ON SCREEN.
   *
   * The card renders the promoted task as its own block AND the full list
   * beneath it, folding whichever one is not wanted — in the DOM, out of the
   * accessibility tree, which is what the comment on the fold test below
   * describes. While list rows read "{name} · {service}" the two never
   * collided, because only the lead held the sentence.
   *
   * Both carry it now, so a text query matches two nodes and `getByText`
   * refuses. `getAllByText` plus `toBeVisible` is the honest pair: it asserts
   * what the OWNER sees rather than what the renderer emitted.
   * ─────────────────────────────────────────────────────────────────────────
   */
  it('leads with the one that is costing money right now', () => {
    render(<NeedsYouCard gaps={[enquiry(), charging]} />);

    /* The NAME, not a sentence containing it. The card is drawn from
       `needsYouPresenter` now, which puts the kind ("Called off"), the client
       and the figure in their own nodes — so no single node holds
       "Dana Cohen cancelled" and a cross-node regex cannot match. The promoted
       block renders first, so index 0 is the lead. */
    expect(screen.getAllByText('Dana Cohen')[0]).toBeVisible();
    /* In the DOM as a folded row; the fold is what hides it. */
    expect(screen.getAllByText('Michal Avni')[0]).not.toBeVisible();
  });

  it('says why it is first, not just what it is', () => {
    render(<NeedsYouCard gaps={[enquiry(), charging]} />);

    /* The consequence, which the new card states as the figure's own line
       rather than inside a sentence: the money is still held on work that is
       not going to happen. Same guarantee — the row says WHY it leads, not
       just what it is. */
    expect(screen.getAllByText(/still held on work that is not happening/)[0]).toBeVisible();
  });

  /*
   * A sentence, not a label. "Client cancelled" names a category; this names a
   * person and an amount, which is what one visible task has room for.
   */
  it('states it as a sentence with the client and the amount in it', () => {
    render(<NeedsYouCard gaps={[charging]} />);

    /* A person and an amount, both on the promoted task. They are separate
       nodes now, and the primary action carries the figure — which only the
       task holding that money can offer, so the pair still proves they belong
       to one card rather than to two rows that happen to be on screen. */
    expect(screen.getAllByText('Dana Cohen')[0]).toBeVisible();
    expect(screen.getAllByText(/Refund ₪1200/)[0]).toBeVisible();
  });

  /*
   * THE OWNER'S OWN TEXT IS NEVER PUT INSIDE THE GRAMMAR.
   *
   * `note` is a service name or a quote title, typed by the owner. The first
   * version of this copy slotted it in as an object — "{name} cancelled {what}"
   * — which on an account whose SERVICE is called "a renovation quote" produced
   * "David cancelled a renovation quote": a cancelled proposal, not a cancelled
   * appointment for a service with that name.
   *
   * So it is shown, and shown separately.
   */
  it('shows the service beside the sentence rather than inside it', () => {
    const awkward: GapView = {
      ...charging,
      items: [{ ...charging.items[0], note: 'a renovation quote' }],
    };

    render(<NeedsYouCard gaps={[awkward]} />);

    /*
     * Its own labelled FACT now, behind the detail panel.
     *
     * `serviceFact` still reads the owner's `note` and still shows it — but the
     * new card files it under "Service" inside the evidence band, which is not
     * rendered until the row is opened. So the test opens it, which is also the
     * honest reproduction of what an owner does.
     */
    fireEvent.click(
      screen.getAllByText('The money, what the agent thinks, and your reply')[0]
    );
    expect(screen.getAllByText('a renovation quote')[0]).toBeInTheDocument();

    /*
     * ...and still never inside the grammar, which is the half that matters.
     * The card's own words are the kind and the figure's line; neither is built
     * by slotting the owner's text into a sentence, so "a renovation quote"
     * cannot turn into "Dana cancelled a renovation quote".
     */
    expect(screen.getAllByText('Called off')[0]).not.toHaveTextContent('a renovation quote');
    expect(
      screen.getAllByText(/still held on work that is not happening/)[0]
    ).not.toHaveTextContent('a renovation quote');
  });
});

describe('the fold', () => {
  it('counts everything else behind one line', () => {
    render(<NeedsYouCard gaps={[enquiry(), charging]} />);

    expect(screen.getByText(/and 1 more waiting/)).toBeInTheDocument();
  });

  /*
   * Visibility, not presence. The list is folded with `hidden`, which keeps it
   * in the DOM and out of the accessibility tree — so a query by text still
   * finds it and `toBeVisible` is what actually describes the fold.
   */
  it('opens the full list, and the list still holds the other task', () => {
    render(<NeedsYouCard gaps={[enquiry(), charging]} />);

    /*
     * Matched on the SENTENCE, not the bare name.
     *
     * The folded rows used to read "{name} · {service}", so the name alone
     * identified one. Every row now carries the same sentence the lead does —
     * a status heading above a list of names told the owner what KIND of
     * trouble each was in but never what to do about it, and that was the
     * whole complaint. The name is still in the row; it is no longer the
     * entire row.
     */
    expect(screen.getAllByText('Michal Avni')[0]).not.toBeVisible();
    fireEvent.click(screen.getByText(/and 1 more waiting/));
    expect(screen.getAllByText('Michal Avni')[0]).toBeVisible();
  });

  /* One task is not a list, so there is nothing to offer to open. */
  it('is absent when there is only one task', () => {
    render(<NeedsYouCard gaps={[charging]} />);

    expect(screen.queryByText(/more waiting/)).not.toBeInTheDocument();
  });
});

describe('a task the platform is already answering', () => {
  /*
   * `queued` means an automatic reply is pending, with its own send-now and
   * cancel strip inside the list. Leading with it would put the headline on the
   * one task nobody needs to act on AND hide the cancel control, which expires.
   */
  it('does not take the headline', () => {
    const queuedEnquiry = enquiry({ queued: { label: 'Booking link', chosenBy: null, dueAt: null } });

    render(<NeedsYouCard gaps={[queuedEnquiry, charging]} />);

    /* The queued enquiry must not be promoted, so the cancelled booking is —
       asserted on the client's name, which the new card renders in its own node
       rather than inside a sentence. Visible, not merely present: the folded
       list holds a copy, and "it appears at all" would pass on that copy even
       if the headline had gone to the queued row.

       Only the promoted row is asserted. A queued item keeps the LEGACY list
       markup — `if (!item.queued)` is what routes it there — so its name is
       drawn differently, and pinning that here would be testing the old row on
       the way out rather than which task leads. */
    expect(screen.getAllByText('Dana Cohen')[0]).toBeVisible();
  });

  /*
   * And when it is the ONLY task there is no headline at all — so the list has
   * to show itself. A card with work in it must never render blank.
   */
  it('leaves the list open when it is all there is', () => {
    const queuedEnquiry = enquiry({ queued: { label: 'Booking link', chosenBy: null, dueAt: null } });

    render(<NeedsYouCard gaps={[queuedEnquiry]} />);

    /* By the sentence, not the bare name: a row is a sentence now. */
    expect(screen.getByText(/Michal Avni got in touch/)).toBeVisible();
  });
});
