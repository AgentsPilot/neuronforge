/**
 * The client-reply card says what the agent made of THIS message.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Seen live on 2026-12-08. A client asked "tell me a bit more about your
 * services"; the receptionist escalated it and wrote a note saying what it
 * understood and why it left it with the owner. The definition already split
 * that note out of the row's description into `note`, but the card's agent
 * band printed only the generic "The agent could not answer this one." The one
 * sentence that explained this message never reached the owner.
 *
 * The generic line stays: it is the headline, and the whole answer when a row
 * carries no note of its own. What must not happen is the note being dropped,
 * or a fallback (`note` falls back to the subject or the quote) being shown as
 * if it were one.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { presentGap, type PresentableItem, type PresentDeps } from '../needsYouPresenter';

/* Keys echo back, so every line falls through to its English fallback. */
const deps: PresentDeps = {
  t: (key: string) => key,
  money: (amount: number) => String(amount),
  day: iso => iso ?? '',
  ago: () => '2 hours',
};

const GENERIC = 'The agent could not answer this one.';
const NOTE = 'There is a general question about the services, and the reply needs the owner.';

function row(extra: Partial<PresentableItem> = {}): PresentableItem {
  return {
    name: 'Dana Levi',
    since: '2026-12-08T03:45:39Z',
    contextKey: 'gaps.from.reply_agent',
    subject: 'Service enquiry',
    quote: 'I would like to know a bit more about your services',
    note: NOTE,
    ...extra,
  };
}

describe('client_reply_waiting shows the agent its own note', () => {
  it('keeps the generic headline and puts the agent note under it', () => {
    const card = presentGap('client_reply_waiting', row(), deps);
    expect(card.verdict).toBe(GENERIC);
    expect(card.because).toBe(NOTE);
  });

  it('falls back to the generic line alone when the row has no note', () => {
    const card = presentGap('client_reply_waiting', row({ note: undefined }), deps);
    expect(card.verdict).toBe(GENERIC);
    expect(card.because).toBeUndefined();
  });

  it('does not present the subject fallback as a note', () => {
    /* A row with no description: the definition sets note to the title. */
    const card = presentGap(
      'client_reply_waiting',
      row({ note: 'Service enquiry', quote: undefined }),
      deps
    );
    expect(card.verdict).toBe(GENERIC);
    expect(card.because).toBeUndefined();
  });

  it('does not repeat the client quote as if the agent had written it', () => {
    const quote = 'I would like to know a bit more about your services';
    const card = presentGap('client_reply_waiting', row({ note: quote, quote }), deps);
    expect(card.because).toBeUndefined();
  });

  it('shows no agent band at all where no agent read the message', () => {
    const card = presentGap('client_reply_waiting', row({ contextKey: undefined }), deps);
    expect(card.verdict).toBeUndefined();
    expect(card.because).toBeUndefined();
  });
});
