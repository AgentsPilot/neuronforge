/**
 * The owner can read why a held message was not sent (Learning Loop Phase A
 * slice 7, A2-R5 acceptance "sends nothing and says why"; SA CR7-3).
 *
 * A "no longer open", "no longer waiting" or "could not confirm" answer
 * settles the row, but the card must NOT clear it on a timer: the reason stays
 * until the owner dismisses it (or the next refresh). Only a successful press
 * settles the row by itself. Every answer is shown in the owner's language,
 * never the server's English sentence.
 *
 * Source guard: reads the card as text, comments blanked.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const code = (file: string) =>
  readFileSync(join(process.cwd(), file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, m => ' '.repeat(m.length));

const card = code('components/business-os/insight/HeldSendCard.tsx');
const press = card.slice(card.indexOf('const press = async'), card.indexOf('return (', card.indexOf('const press = async')));

describe('the held card keeps the reason on screen (CR7-3)', () => {
  it('calls onSettled from a press only after a success', () => {
    const calls = press.match(/onSettled\(\)/g) ?? [];
    expect(calls).toHaveLength(1);
    expect(press.indexOf('onSettled()')).toBeGreaterThan(press.indexOf('if (response.ok && data?.success)'));
    expect(press.indexOf('onSettled()')).toBeLessThan(press.indexOf("kind: settled ? 'closed' : 'refused'"));
  });

  it('a settled refusal is kept in a "closed" state, with its own dismiss button', () => {
    expect(press).toMatch(/code\?\.startsWith\('not_open'\) \|\| code\?\.startsWith\('not_held'\)/);
    expect(press).toMatch(/code === 'not_confirmed'/);
    expect(card).toMatch(/state\.kind === 'closed' && \(\s*<div>\s*<button\s*type="button"\s*onClick=\{onSettled\}/);
    expect(card).not.toMatch(/setTimeout\(/);
  });

  it('every refusal is said in the owner\'s language', () => {
    for (const key of [
      'held.notOpenAnyMore.invoicePaid',
      'held.notOpenAnyMore.quoteAnswered',
      'held.noLongerWaiting',
      'held.notSent',
      'held.notConfirmed',
      'held.unreadable',
      'held.dismiss',
    ]) {
      expect([key, card.includes(`'${key}'`)]).toEqual([key, true]);
      for (const language of ['en', 'he', 'es']) {
        const dictionary = readFileSync(join(process.cwd(), `lib/business-os/translations/${language}.ts`), 'utf8');
        expect([language, key, dictionary.includes(`'${key}':`)]).toEqual([language, key, true]);
      }
    }
  });
});
