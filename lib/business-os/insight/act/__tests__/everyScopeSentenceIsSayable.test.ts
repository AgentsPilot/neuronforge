/**
 * The scope is stated before the click, in the owner's own language.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Act-on-approval is only a real guarantee if the person approving knows what
 * they are approving. `ACTION_CEILINGS` makes `scopeKey` mandatory for exactly
 * that reason — a key rather than a sentence, because the server has no reader
 * whose language it could know.
 *
 * A key with no entry renders as the key. INV-4's four simultaneous leaks were
 * all this shape, and the one that mattered most ran only when the LLM area was
 * off: exactly when the owner can least shrug it off. A missing scope sentence
 * would put `advisor.scope.enqueue_insight_actions` above a button that writes
 * to their clients.
 *
 * So: every declared action has a sentence, in all three dictionaries, and none
 * of them is the key.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { ACTION_CEILINGS } from '../actionCeilings';
import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';

const DICTIONARIES: Array<[string, Record<string, string>]> = [
  ['en', en as unknown as Record<string, string>],
  ['he', he as unknown as Record<string, string>],
  ['es', es as unknown as Record<string, string>],
];

describe('every action the advisor can take says what it will do', () => {
  const actions = Object.entries(ACTION_CEILINGS);

  it('there are actions to check', () => {
    expect(actions.length).toBeGreaterThanOrEqual(9);
  });

  for (const [language, dictionary] of DICTIONARIES) {
    describe(language, () => {
      for (const [action, ceiling] of actions) {
        it(`${action} has a sentence`, () => {
          const sentence = dictionary[ceiling.scopeKey];

          expect(typeof sentence).toBe('string');
          expect(sentence).not.toBe(ceiling.scopeKey);
          /* A sentence, not a word: this is the thing a person reads first. */
          expect((sentence ?? '').trim().length).toBeGreaterThan(12);
        });
      }
    });
  }

  it('the sentence for writing to clients says how many', () => {
    /*
     * The one action that reaches people must name the SIZE of what it will do,
     * not merely that it will do it. "This will write to 14 of your clients" is
     * an approval; "this contacts your clients" is not.
     */
    for (const [, dictionary] of DICTIONARIES) {
      expect(dictionary[ACTION_CEILINGS.enqueue_insight_actions.scopeKey]).toContain('{n}');
    }
  });

  it('no two actions share a sentence', () => {
    /*
     * A shared key means two different blast radii described by one sentence,
     * and the person approving cannot tell which they got.
     */
    const keys = actions.map(([, c]) => c.scopeKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
