/**
 * The "Client wrote back" card shows the client's real message, the story so
 * far, and the one thing the owner must do next (ClickUp 1gaepaw148e).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Two owner reports behind it. The card showed a subject and no words whenever
 * the agent's optional quote was empty (8 of 19 rows in a month). And a reply
 * the agent had already written looked like every other card, so the owner
 * did not know a draft was waiting for one check.
 *
 * Pinned: the stored message wins over the quote, the quote still serves old
 * rows; each of the three states has its own next step; the story names only
 * what happened; the agent's own reply is not called "a suggested start".
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { presentGap, type PresentableItem, type PresentDeps } from '../needsYouPresenter';

/* Keys echo back, so every line falls through to its English fallback. */
const deps: PresentDeps = {
  t: (key: string) => key,
  money: (amount: number) => String(amount),
  /* The date as given, so the assertions can name it. */
  day: iso => (iso ? iso.slice(0, 10) : ''),
  ago: () => '2 hours',
};

const MESSAGE = 'Hi,\n\nCan we move Tuesday to Thursday?\n\nThanks';

function row(extra: Partial<PresentableItem> = {}): PresentableItem {
  return {
    name: 'Tal Omer',
    since: '2026-12-09T08:00:00Z',
    contextKey: 'gaps.from.reply_agent',
    subject: 'Tuesday',
    quote: 'Can we move Tuesday to Thursday?',
    note: 'There is a request to move the appointment.',
    ...extra,
  };
}

describe('client_reply_waiting: the client\'s own message', () => {
  it('shows the stored message rather than the quote', () => {
    const card = presentGap('client_reply_waiting', row({ clientMessage: MESSAGE }), deps);
    expect(card.words).toBe(MESSAGE);
  });

  it('falls back to the quote on rows written before the column', () => {
    const card = presentGap('client_reply_waiting', row(), deps);
    expect(card.words).toBe('Can we move Tuesday to Thursday?');
  });

  it('shows the message even when the model left the quote empty', () => {
    const card = presentGap(
      'client_reply_waiting',
      row({ quote: undefined, clientMessage: MESSAGE }),
      deps
    );
    expect(card.words).toBe(MESSAGE);
  });
});

describe('client_reply_waiting: the next step', () => {
  it('a waiting draft: check it and send it, with the agent-draft hint', () => {
    const card = presentGap(
      'client_reply_waiting',
      row({ agentDrafted: true, draftBody: 'Thursday at 10 works.', agentActedAt: '2026-12-09T08:05:00Z' }),
      deps
    );
    expect(card.nextStep).toBe('The agent wrote a reply to Tal. Check it and send it.');
    expect(card.primaryLabel).toBe('Send the reply');
    expect(card.reply?.hint).toBe('Written by the agent from your service list. Check it before sending.');
    expect(card.reply?.hint).not.toContain('suggested');
  });

  it('a handed-over message: the reason, then reply yourself, one full stop each', () => {
    const card = presentGap(
      'client_reply_waiting',
      row({ agentDrafted: undefined, draftBody: 'Thanks, I will check.' }),
      deps
    );
    expect(card.nextStep).toBe(
      'The agent could not answer this. There is a request to move the appointment. Reply to Tal yourself.'
    );
    /* The holding reply keeps its own honest label. */
    expect(card.reply?.hint).toBe('A suggested start · check it before sending.');
  });

  it('a handed-over message with no note of its own still names the step', () => {
    const card = presentGap('client_reply_waiting', row({ note: undefined }), deps);
    expect(card.nextStep).toBe('The agent could not answer this. Reply to Tal yourself.');
  });

  it('answered from the card: only closing is left, whatever the agent did', () => {
    const card = presentGap(
      'client_reply_waiting',
      row({ agentDrafted: true, draftBody: 'Thursday works.', answeredAt: '2026-12-10T09:00:00Z' }),
      deps
    );
    expect(card.nextStep).toBe('You replied 2026-12-10. Mark it handled when the conversation is done.');
  });
});

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * THE CARD AFTER THE REPLY HAS GONE (reported 2026-12-13).
 *
 * Sending does not clear the row, so this card has a second state — and both
 * lines that describe it were still written for the first one. The headline
 * announced "Client wrote back" above its own "you replied on the 13th", and
 * the hint under the collapsed box still said "check it before sending" about
 * a message already with the client.
 *
 * The draft stays on the row after sending, which is why its presence cannot
 * be what decides either line.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe('client_reply_waiting: once the owner has answered', () => {
  const answered = (extra: Partial<PresentableItem> = {}) =>
    presentGap(
      'client_reply_waiting',
      row({ answeredAt: '2026-12-10T09:00:00Z', ...extra }),
      deps
    );

  it('the headline stops announcing a message that was answered', () => {
    expect(answered().kind).toBe('Waiting to be closed');
  });

  it('and still announces one that was not', () => {
    const card = presentGap('client_reply_waiting', row(), deps);
    expect(card.kind).toBe('Client wrote back');
  });

  it('the holding reply is no longer offered for checking', () => {
    expect(answered({ draftBody: 'Thanks, I will check.' }).reply?.hint).toBe('');
  });

  it("nor is the agent's own draft, which is still on the row", () => {
    expect(
      answered({ agentDrafted: true, draftBody: 'Thursday works.' }).reply?.hint
    ).toBe('');
  });

  it('a drafted row with no stored draft is not called a hand-over', () => {
    const card = presentGap('client_reply_waiting', row({ agentDrafted: true, draftBody: undefined }), deps);
    expect(card.nextStep).toBeUndefined();
  });

  it('no agent behind the row: no next-step line, the card as before', () => {
    const card = presentGap('client_reply_waiting', row({ contextKey: undefined }), deps);
    expect(card.nextStep).toBeUndefined();
  });
});

describe('client_reply_waiting: the story', () => {
  it('wrote, drafted, replied: every step that happened, in order', () => {
    const card = presentGap(
      'client_reply_waiting',
      row({
        agentDrafted: true,
        draftBody: 'Thursday works.',
        agentActedAt: '2026-12-09T08:05:00Z',
        answeredAt: '2026-12-10T09:00:00Z',
      }),
      deps
    );
    expect(card.story).toBe(
      'Tal wrote 2026-12-09 → the agent drafted a reply 2026-12-09 → you answered 2026-12-10'
    );
  });

  it('a handed-over message, not yet answered: no "still waiting" padding', () => {
    const card = presentGap(
      'client_reply_waiting',
      row({ agentActedAt: '2026-12-09T08:05:00Z' }),
      deps
    );
    expect(card.story).toBe('Tal wrote 2026-12-09 → the agent passed it to you 2026-12-09');
  });

  it('an old row with no agent date keeps "still waiting"', () => {
    const card = presentGap('client_reply_waiting', row(), deps);
    expect(card.story).toBe('Tal wrote 2026-12-09 → still waiting');
  });
});
