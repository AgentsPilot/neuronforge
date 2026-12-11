/**
 * @jest-environment jsdom
 */

/**
 * The one-time quiet question (learning loop Phase B, B-5; B1-R6, OB-3, OB-6,
 * B1-R10, copy 5.3 approved in OB-8).
 *
 *   - exactly two answers, by label: Not relevant and Not now;
 *   - each answer posts once and shows its own done line;
 *   - closing sends nothing (the spell is already stored as unanswered);
 *   - a failed answer shows its own error line (OB-10) and keeps both answers;
 *   - focus moves to the question, which is a labelled region;
 *   - Hebrew renders right to left with the Hebrew labels;
 *   - the layout (owner round 2026-12-09): the words and the two answers in
 *     one wrapping row; Not relevant is the filled primary, Not now the
 *     outlined secondary, as on the Needs-you card;
 *   - the copy keys exist in en, he and es, with no em dash, and the Hebrew is
 *     exactly as approved.
 *
 * No network: `onAnswer` is a mock.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';
import { QuietQuestion } from '../QuietQuestion';

let mockLanguage: 'en' | 'he' = 'en';
jest.mock('@/lib/business-os/LanguageContext', () => {
  /* The real copy, so the test reads labels the owner reads. */
  const dicts = {
    en: jest.requireActual('@/lib/business-os/translations/en').en,
    he: jest.requireActual('@/lib/business-os/translations/he').he,
  } as Record<string, Record<string, string>>;
  return {
    useLanguage: () => ({
      t: (key: string) => dicts[mockLanguage][key] ?? key,
      isRTL: mockLanguage === 'he',
    }),
  };
});

beforeEach(() => {
  mockLanguage = 'en';
});

const KEYS = [
  'insights.quiet.prompt.title',
  'insights.quiet.prompt.question',
  'insights.quiet.answer.notRelevant',
  'insights.quiet.answer.notNow',
  'insights.quiet.done.notNow',
  'insights.quiet.done.notRelevant',
  'insights.quiet.error',
  'insights.quiet.answerError',
] as const;

const INSIGHT = '22222222-2222-4222-8222-222222222222';

describe('the question', () => {
  it('asks with exactly two answers, and focus moves to it', () => {
    render(<QuietQuestion insightId={INSIGHT} onAnswer={jest.fn()} onClose={jest.fn()} />);

    const region = screen.getByRole('region', { name: en['insights.quiet.prompt.title'] });
    expect(document.activeElement).toBe(region);
    expect(screen.getByText(en['insights.quiet.prompt.question'])).toBeTruthy();

    const answers = screen.getAllByRole('button').filter((b) => b.getAttribute('aria-label') === null);
    expect(answers.map((b) => b.textContent)).toEqual(['Not relevant', 'Not now']);
  });

  it('Not relevant: posts once for this insight, then its done line', async () => {
    const onAnswer = jest.fn().mockResolvedValue(true);
    render(<QuietQuestion insightId={INSIGHT} onAnswer={onAnswer} onClose={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Not relevant' }));
    await waitFor(() => expect(screen.getByText(en['insights.quiet.done.notRelevant'])).toBeTruthy());
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith(INSIGHT, 'not_relevant');
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
  });

  it('Not now: its own done line (hidden for 30 days)', async () => {
    const onAnswer = jest.fn().mockResolvedValue(true);
    render(<QuietQuestion insightId={INSIGHT} onAnswer={onAnswer} onClose={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.getByText(en['insights.quiet.done.notNow'])).toBeTruthy());
    expect(onAnswer).toHaveBeenCalledWith(INSIGHT, 'not_now');
  });

  it('closing sends nothing: the spell is already stored as unanswered (Not now, 30 days)', () => {
    const onAnswer = jest.fn();
    const onClose = jest.fn();
    render(<QuietQuestion insightId={INSIGHT} onAnswer={onAnswer} onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: en['common.close'] }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('a failed answer shows the error line and keeps both answers', async () => {
    const onAnswer = jest.fn().mockResolvedValue(false);
    render(<QuietQuestion insightId={INSIGHT} onAnswer={onAnswer} onClose={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(en['insights.quiet.answerError']));
    /* OB-10: the answer path has its own line, never the Show again one (OB-11). */
    expect(screen.queryByText(en['insights.quiet.error'])).toBeNull();
    expect(screen.getByRole('button', { name: 'Not relevant' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy();
  });
});

describe('Hebrew, right to left (QA B-5 edge case 2)', () => {
  it('renders rtl with the Hebrew question and answers', () => {
    mockLanguage = 'he';
    render(<QuietQuestion insightId={INSIGHT} onAnswer={jest.fn()} onClose={jest.fn()} />);

    const host = screen.getByTestId('quiet-question');
    expect(host.style.direction).toBe('rtl');
    expect(screen.getByRole('region', { name: he['insights.quiet.prompt.title'] })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'לא רלוונטי' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'לא עכשיו' })).toBeTruthy();
  });

  it('English renders left to right', () => {
    render(<QuietQuestion insightId={INSIGHT} onAnswer={jest.fn()} onClose={jest.fn()} />);
    expect(screen.getByTestId('quiet-question').style.direction).toBe('ltr');
  });
});

describe('the layout (owner round 2026-12-09)', () => {
  /** The nearest ancestor that lays out as a flex row. */
  const flexRowOf = (el: HTMLElement): HTMLElement | null => {
    let node = el.parentElement;
    while (node && node.style.display !== 'flex') node = node.parentElement;
    return node;
  };

  it('the words and the two answers share one wrapping row', () => {
    render(<QuietQuestion insightId={INSIGHT} onAnswer={jest.fn()} onClose={jest.fn()} />);

    const title = screen.getByText(en['insights.quiet.prompt.title']);
    const row = flexRowOf(title);
    expect(row).not.toBeNull();
    expect(row!.style.flexWrap).toBe('wrap');
    expect(row!.style.justifyContent).toBe('space-between');

    const primary = screen.getByRole('button', { name: 'Not relevant' });
    const secondary = screen.getByRole('button', { name: 'Not now' });
    /* The buttons sit in their own group, and that group is a child of the same row. */
    const group = flexRowOf(primary);
    expect(group).toBe(flexRowOf(secondary));
    expect(flexRowOf(group!)).toBe(row);
    expect(row!.contains(title)).toBe(true);
  });

  /*
   * jsdom drops any declaration whose value uses `var(...)`, so the rendered
   * check covers what it can see (white text on the primary, a transparent
   * secondary) and the source check pins the token values, as
   * `oneDashboardOneButton.guard` does for the card.
   */
  it('Not relevant is the filled primary; Not now the outlined secondary, never a filled box', () => {
    render(<QuietQuestion insightId={INSIGHT} onAnswer={jest.fn()} onClose={jest.fn()} />);

    const primary = screen.getByRole('button', { name: 'Not relevant' });
    expect(primary.style.color).toBe('rgb(255, 255, 255)');
    expect(primary.style.background).not.toBe('transparent');

    const secondary = screen.getByRole('button', { name: 'Not now' });
    expect(secondary.style.background).toBe('transparent');
    expect(secondary.style.color).not.toBe('rgb(255, 255, 255)');

    const source = readFileSync(join(__dirname, '..', 'QuietQuestion.tsx'), 'utf8');
    const notRelevantButton = source.slice(source.indexOf("answer('not_relevant')"), source.indexOf("{t('insights.quiet.answer.notRelevant')}"));
    const notNowButton = source.slice(source.indexOf("answer('not_now')"), source.indexOf("{t('insights.quiet.answer.notNow')}"));
    expect(notRelevantButton).toMatch(/background: 'var\(--v2-primary\)'/);
    expect(notNowButton).toMatch(/background: 'transparent'/);
    expect(notNowButton).toMatch(/border border-\[var\(--v2-border\)\] hover:border-\[var\(--v2-text-muted\)\]/);
    expect(notNowButton).not.toMatch(/border: '1px solid/);
    expect(notNowButton).toMatch(/color: 'var\(--v2-text-secondary\)'/);
    expect(notNowButton).not.toMatch(/var\(--v2-primary\)|var\(--v2-surface\)/);
  });

  it('after an answer saves, focus goes back to the question, not the page body (SA finalize suggestion)', async () => {
    const onAnswer = jest.fn().mockResolvedValue(true);
    render(<QuietQuestion insightId={INSIGHT} onAnswer={onAnswer} onClose={jest.fn()} />);
    const region = screen.getByTestId('quiet-question');

    const button = screen.getByRole('button', { name: 'Not relevant' });
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);

    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
    expect(document.activeElement).toBe(region);
  });

  it('after an answer the done line takes the row and the buttons leave', async () => {
    const onAnswer = jest.fn().mockResolvedValue(true);
    render(<QuietQuestion insightId={INSIGHT} onAnswer={onAnswer} onClose={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(en['insights.quiet.done.notNow']));
    expect(screen.queryByRole('button', { name: 'Not relevant' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
  });
});

describe('the copy (5.3, approved OB-8)', () => {
  it.each(KEYS)('%s exists in en, he and es, with no em dash', (key) => {
    for (const dict of [en, he, es] as Array<Record<string, string>>) {
      expect(typeof dict[key]).toBe('string');
      expect(dict[key].length).toBeGreaterThan(0);
      expect(dict[key]).not.toMatch(/—/);
    }
  });

  it('the Hebrew is exactly as approved', () => {
    const h = he as Record<string, string>;
    expect(KEYS.map((k) => h[k])).toEqual([
      'המלצה מהסוג הזה נדחתה 3 פעמים ברצף.',
      'זה לא רלוונטי לעסק, או רק לא עכשיו?',
      'לא רלוונטי',
      'לא עכשיו',
      'המלצות מהסוג הזה יוסתרו ל-30 יום.',
      'המלצות מהסוג הזה לא יוצגו יותר. אפשר להחזיר אותן בכל עת.',
      'השמירה לא הצליחה. המלצות מהסוג הזה עדיין מוסתרות. כדאי לנסות שוב.',
      'השמירה לא הצליחה. בינתיים המלצות מהסוג הזה מוסתרות ל-30 יום. כדאי לנסות שוב.',
    ]);
  });

  it('the English and Spanish are exactly as approved', () => {
    const e = en as Record<string, string>;
    const s = es as Record<string, string>;
    expect(KEYS.map((k) => e[k])).toEqual([
      "You've passed on this kind of advice 3 times in a row.",
      'Is it not relevant to your business, or just not now?',
      'Not relevant',
      'Not now',
      'Got it. This kind of advice is hidden for 30 days.',
      "Got it. This kind of advice won't be shown again. You can bring it back any time.",
      "That didn't save. This kind of advice is still hidden. Please try again.",
      "That didn't save. For now this kind of advice is hidden for 30 days. Please try again.",
    ]);
    expect(KEYS.map((k) => s[k])).toEqual([
      'Has descartado este tipo de consejo 3 veces seguidas.',
      '¿No es relevante para tu negocio o simplemente ahora no?',
      'No es relevante',
      'Ahora no',
      'Entendido. Este tipo de consejo queda oculto durante 30 días.',
      'Entendido. No volveremos a mostrar este tipo de consejo. Puedes recuperarlo cuando quieras.',
      'No se pudo guardar. Este tipo de consejo sigue oculto. Inténtalo de nuevo.',
      'No se pudo guardar. Por ahora este tipo de consejo queda oculto durante 30 días. Inténtalo de nuevo.',
    ]);
  });
});
