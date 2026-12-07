import { draftOutcomeOf } from './draftOutcome';

describe('draftOutcomeOf', () => {
  it('says no_draft when the reply was not sent from an agent draft', () => {
    expect(draftOutcomeOf(false, 'anything', 'Hello')).toBe('no_draft');
  });

  it('says unknown when there was a draft but its text could not be read', () => {
    expect(draftOutcomeOf(true, null, 'Hello')).toBe('unknown');
    expect(draftOutcomeOf(true, '   ', 'Hello')).toBe('unknown');
  });

  it('counts a formatting round-trip through the editor as sent as drafted', () => {
    const draft = 'Hi Dana,\n\nHere are the options:\n- Monday 10:00\n- Tuesday 14:00\n\nThanks!';
    const sent = 'Hi Dana,\nHere are the options:\n• Monday 10:00\n• Tuesday 14:00\nThanks!';
    expect(draftOutcomeOf(true, draft, sent)).toBe('sent_as_drafted');
  });

  it('counts a changed word as an edit', () => {
    expect(draftOutcomeOf(true, 'See you on Monday.', 'See you on Tuesday.')).toBe('edited');
  });

  it('counts added text as an edit', () => {
    expect(draftOutcomeOf(true, 'Thanks!', 'Thanks! The invoice is attached.')).toBe('edited');
  });

  it('compares Hebrew text by its letters', () => {
    expect(draftOutcomeOf(true, 'שלום, נתראה ביום שני.', 'שלום נתראה ביום שני')).toBe('sent_as_drafted');
    expect(draftOutcomeOf(true, 'נתראה ביום שני', 'נתראה ביום שלישי')).toBe('edited');
  });
});
