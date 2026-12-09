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
 *   - the copy keys exist in en, he and es, with no em dash, and the Hebrew is
 *     exactly as approved.
 *
 * No network: `onAnswer` is a mock.
 */

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';
import { QuietQuestion } from '../QuietQuestion';

jest.mock('@/lib/business-os/LanguageContext', () => {
  /* The real English copy, so the test reads labels the owner reads. */
  const { en: dict } = jest.requireActual('@/lib/business-os/translations/en');
  return { useLanguage: () => ({ t: (key: string) => (dict as Record<string, string>)[key] ?? key, isRTL: false }) };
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
