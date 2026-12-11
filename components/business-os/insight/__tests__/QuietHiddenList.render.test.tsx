/**
 * @jest-environment jsdom
 */

/**
 * The hidden advice footer and list, with Show again (learning loop Phase B,
 * slice B-6; B1-R9, B1-R10, copy 5.3 approved in OB-8, SA condition 1).
 *
 *   - nothing quiet: nothing rendered (the flag-off case: `types` is empty);
 *   - the footer: singular at 1, plural with the count at 2;
 *   - "Show list" opens a labelled list that takes focus;
 *   - rows by reason: "Hidden until {date}" (her language, the business clock)
 *     and "Hidden: not relevant";
 *   - the label: static first, then her card's title, then the type id;
 *   - Show again: success says "This kind of advice will show again." (and the
 *     line stays when the last row leaves); failure shows the error line and
 *     keeps the row;
 *   - Hebrew renders right to left with the approved copy;
 *   - the new keys exist in en, he and es, exactly as approved, no em dash.
 *
 * No network: `onShowAgain` is a mock.
 */

import '@testing-library/jest-dom';
import { readFileSync } from 'fs';
import { join } from 'path';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';
import type { QuietTypeInfo } from '@/hooks/useInsights';
import { QuietHiddenList } from '../QuietHiddenList';

let mockLanguage: 'en' | 'he' = 'en';
jest.mock('@/lib/business-os/LanguageContext', () => {
  const dicts = {
    en: jest.requireActual('@/lib/business-os/translations/en').en,
    he: jest.requireActual('@/lib/business-os/translations/he').he,
  } as Record<string, Record<string, string>>;
  return {
    useLanguage: () => ({
      language: mockLanguage,
      isRTL: mockLanguage === 'he',
      /* The provider's own behaviour: the key itself when missing; `{name}` substituted. */
      t: (key: string, vars?: Record<string, string | number>) => {
        let text = dicts[mockLanguage][key] ?? key;
        for (const [k, v] of Object.entries(vars ?? {})) text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
        return text;
      },
      timeZoneOptions: (options: Intl.DateTimeFormatOptions = {}) => ({ ...options, timeZone: 'Asia/Jerusalem' }),
    }),
  };
});

/* 2027-01-08 23:30 UTC is already 9 January in Jerusalem: the business clock decides the day. */
const UNTIL = '2027-01-08T23:30:00.000Z';

const notRelevant: QuietTypeInfo = {
  recommendationType: 'crm_cold_leads',
  state: 'quiet_not_relevant',
  hiddenUntil: null,
  insightId: 'i1',
  fallbackTitle: 'Leads gone cold',
};
/*
 * The two below use type ids no dictionary knows: every catalogued detector and
 * story has a static label since WR-12 was closed, so the title and type-id
 * steps are reached only by a type added later.
 */
const notNow: QuietTypeInfo = {
  recommendationType: 'correlated_some_future_story',
  state: 'quiet_not_now',
  hiddenUntil: UNTIL,
  insightId: 'i2',
  fallbackTitle: 'Deals are stuck',
};
const unanswered: QuietTypeInfo = {
  recommendationType: 'some_future_detector',
  state: 'quiet_unanswered',
  hiddenUntil: UNTIL,
  insightId: null,
  fallbackTitle: null,
};

const KEYS = [
  'insights.quiet.footer_one',
  'insights.quiet.footer_other',
  'insights.quiet.showList',
  'insights.quiet.list.title',
  'insights.quiet.row.until',
  'insights.quiet.row.notRelevant',
  'insights.quiet.row.showAgain',
  'insights.quiet.undone',
  'insights.quiet.error',
] as const;

beforeEach(() => {
  mockLanguage = 'en';
});

describe('the footer', () => {
  it('renders nothing when nothing is quiet (and so with the flag off)', () => {
    const { container } = render(<QuietHiddenList types={[]} onShowAgain={jest.fn()} />);
    expect(container.innerHTML).toBe('');
  });

  it('singular at 1', () => {
    render(<QuietHiddenList types={[notRelevant]} onShowAgain={jest.fn()} />);
    expect(screen.getByText('1 kind of advice hidden')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show list' })).toBeTruthy();
  });

  it('plural with the count at 2', () => {
    render(<QuietHiddenList types={[notRelevant, notNow]} onShowAgain={jest.fn()} />);
    expect(screen.getByText('2 kinds of advice hidden')).toBeTruthy();
  });
});

describe('the list', () => {
  it('Show list opens a labelled list that takes focus and says it is open', () => {
    render(<QuietHiddenList types={[notRelevant, notNow]} onShowAgain={jest.fn()} />);
    const toggle = screen.getByRole('button', { name: 'Show list' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Hidden advice' })).toBeNull();

    fireEvent.click(toggle);

    const region = screen.getByRole('region', { name: 'Hidden advice' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-controls')).toBe(region.id);
    expect(document.activeElement).toBe(region);
  });

  it('rows by reason: not relevant, and hidden until a date read on the business clock', () => {
    render(<QuietHiddenList types={[notRelevant, notNow, unanswered]} onShowAgain={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));

    const rows = screen.getAllByTestId('quiet-hidden-row');
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('Hidden: not relevant');
    const date = new Date(UNTIL).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jerusalem' });
    expect(date).toContain('9');
    expect(rows[1].textContent).toContain(`Hidden until ${date}`);
    expect(rows[2].textContent).toContain(`Hidden until ${date}`);
  });

  it('the reason is keyed on the state: a dated state with no date shows no reason, never "not relevant"', () => {
    const datedWithoutDate: QuietTypeInfo = { ...notNow, recommendationType: 'conv_no_next_step', hiddenUntil: null };
    const notRelevantWithDate: QuietTypeInfo = { ...notRelevant, hiddenUntil: UNTIL };
    render(<QuietHiddenList types={[datedWithoutDate, notRelevantWithDate]} onShowAgain={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));

    const rows = screen.getAllByTestId('quiet-hidden-row');
    expect(rows[0].textContent).not.toContain('Hidden: not relevant');
    expect(rows[0].textContent).not.toContain('Hidden until');
    expect(rows[0].textContent).toContain(en['insight.detector.conv_no_next_step']);
    expect(rows[1].textContent).toContain('Hidden: not relevant');
    expect(rows[1].textContent).not.toContain('Hidden until');
  });

  it('a catalogued story shows its own static label, not her card title (WR-12)', () => {
    const story: QuietTypeInfo = { ...notNow, recommendationType: 'correlated_pipeline_stall' };
    render(<QuietHiddenList types={[story]} onShowAgain={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));
    const row = screen.getByTestId('quiet-hidden-row');
    expect(row.textContent).toContain(en['insight.detector.correlated_pipeline_stall']);
    expect(row.textContent).not.toContain('Deals are stuck');
  });

  it('the heading shows over rows and hides once the last row is shown again (owner round 2026-12-09)', async () => {
    const onShowAgain = jest.fn().mockResolvedValue(true);
    const { rerender } = render(<QuietHiddenList types={[notRelevant]} onShowAgain={onShowAgain} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));
    expect(screen.getByText('Hidden advice')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Show again' }));
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
    rerender(<QuietHiddenList types={[]} onShowAgain={onShowAgain} />);

    expect(screen.getByText('Hidden advice')).not.toBeVisible();
    /* Still the region's label, unseen. */
    expect(screen.getByRole('region', { name: 'Hidden advice' })).toBeTruthy();
  });

  it('Show again is the outlined secondary: transparent, a border, never a filled primary (owner round 2026-12-09)', () => {
    render(<QuietHiddenList types={[notRelevant]} onShowAgain={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));
    const button = screen.getByRole('button', { name: 'Show again' });
    expect(button.style.background).toBe('transparent');
    expect(button.style.color).not.toBe('rgb(255, 255, 255)');

    /* jsdom drops `var(...)` values, so the tokens are pinned on the source. */
    const source = readFileSync(join(__dirname, '..', 'QuietHiddenList.tsx'), 'utf8');
    const showAgainButton = source.slice(source.indexOf('onClick={() => void showAgain('), source.indexOf("{t('insights.quiet.row.showAgain')}"));
    expect(showAgainButton).toMatch(/background: 'transparent'/);
    expect(showAgainButton).toMatch(/border border-\[var\(--v2-border\)\] hover:border-\[var\(--v2-text-muted\)\]/);
    expect(showAgainButton).not.toMatch(/border: '1px solid/);
    expect(showAgainButton).not.toMatch(/var\(--v2-primary\)/);
  });

  it('labels: static first, then her card title, then the readable type id', () => {
    render(<QuietHiddenList types={[notRelevant, notNow, unanswered]} onShowAgain={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));

    const rows = screen.getAllByTestId('quiet-hidden-row');
    expect(rows[0].textContent).toContain(en['insight.detector.crm_cold_leads']);
    expect(rows[0].textContent).not.toContain('Leads gone cold');
    expect(rows[1].textContent).toContain('Deals are stuck');
    expect(rows[2].textContent).toContain('some future detector');
  });

  it('each Show again is a button that names its type', () => {
    render(<QuietHiddenList types={[notRelevant, notNow]} onShowAgain={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));

    const buttons = screen.getAllByRole('button', { name: 'Show again' });
    expect(buttons).toHaveLength(2);
    const described = document.getElementById(buttons[1].getAttribute('aria-describedby') ?? '');
    expect(described?.textContent).toBe('Deals are stuck');
  });
});

describe('Show again', () => {
  it('success: posts once for the type, then says it will show again', async () => {
    const onShowAgain = jest.fn().mockResolvedValue(true);
    render(<QuietHiddenList types={[notRelevant, notNow]} onShowAgain={onShowAgain} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));

    fireEvent.click(screen.getAllByRole('button', { name: 'Show again' })[1]);

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('This kind of advice will show again.'));
    expect(onShowAgain).toHaveBeenCalledTimes(1);
    expect(onShowAgain).toHaveBeenCalledWith('correlated_some_future_story');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('after the host reloads without the row, it is gone; the done line stays even when nothing is left', async () => {
    const onShowAgain = jest.fn().mockResolvedValue(true);
    const { rerender } = render(<QuietHiddenList types={[notRelevant]} onShowAgain={onShowAgain} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show again' }));
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());

    rerender(<QuietHiddenList types={[]} onShowAgain={onShowAgain} />);

    expect(screen.queryAllByTestId('quiet-hidden-row')).toHaveLength(0);
    expect(screen.queryByText('1 kind of advice hidden')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('This kind of advice will show again.');
  });

  it('failure: the error line, the row kept, and it can be tried again', async () => {
    const onShowAgain = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<QuietHiddenList types={[notRelevant]} onShowAgain={onShowAgain} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));

    fireEvent.click(screen.getByRole('button', { name: 'Show again' }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe("That didn't save. This kind of advice is still hidden. Please try again."));
    expect(screen.getAllByTestId('quiet-hidden-row')).toHaveLength(1);
    expect(screen.queryByRole('status')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show again' }));
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Hebrew, right to left', () => {
  it('renders rtl with the approved copy', async () => {
    mockLanguage = 'he';
    const onShowAgain = jest.fn().mockResolvedValue(false);
    render(<QuietHiddenList types={[notRelevant, notNow]} onShowAgain={onShowAgain} />);

    const host = screen.getByTestId('quiet-hidden-list');
    expect(host.style.direction).toBe('rtl');
    expect(screen.getByText('2 סוגי המלצות מוסתרים')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'הצגת הרשימה' }));
    expect(screen.getByRole('region', { name: 'המלצות מוסתרות' })).toBeTruthy();
    expect(screen.getAllByTestId('quiet-hidden-row')[0].textContent).toContain('מוסתר: לא רלוונטי');
    expect(screen.getAllByTestId('quiet-hidden-row')[1].textContent).toContain('מוסתר עד ');

    fireEvent.click(screen.getAllByRole('button', { name: 'להציג שוב' })[0]);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(he['insights.quiet.error']));
  });

  it('singular in Hebrew', () => {
    mockLanguage = 'he';
    render(<QuietHiddenList types={[notRelevant]} onShowAgain={jest.fn()} />);
    expect(screen.getByText('סוג המלצה אחד מוסתר')).toBeTruthy();
  });
});

describe('the copy (5.3, approved OB-8)', () => {
  it('every key exists in en, he and es, with no em dash', () => {
    for (const dict of [en, he, es] as Array<Record<string, string>>) {
      for (const key of KEYS) {
        expect([key, typeof dict[key]]).toEqual([key, 'string']);
        expect([key, dict[key].includes('—')]).toEqual([key, false]);
      }
    }
  });

  it('is exactly as approved', () => {
    const approved: Record<string, [string, string, string]> = {
      'insights.quiet.footer_one': ['1 kind of advice hidden', 'סוג המלצה אחד מוסתר', '1 tipo de consejo oculto'],
      'insights.quiet.footer_other': ['{count} kinds of advice hidden', '{count} סוגי המלצות מוסתרים', '{count} tipos de consejo ocultos'],
      'insights.quiet.showList': ['Show list', 'הצגת הרשימה', 'Ver la lista'],
      'insights.quiet.list.title': ['Hidden advice', 'המלצות מוסתרות', 'Consejos ocultos'],
      'insights.quiet.row.until': ['Hidden until {date}', 'מוסתר עד {date}', 'Oculto hasta el {date}'],
      'insights.quiet.row.notRelevant': ['Hidden: not relevant', 'מוסתר: לא רלוונטי', 'Oculto: no es relevante'],
      'insights.quiet.row.showAgain': ['Show again', 'להציג שוב', 'Volver a mostrar'],
      'insights.quiet.undone': ['This kind of advice will show again.', 'המלצות מהסוג הזה יוצגו שוב.', 'Este tipo de consejo volverá a mostrarse.'],
      /* OB-11 (SA CR-B6-1): a failed Show again says the type is still hidden. */
      'insights.quiet.error': [
        "That didn't save. This kind of advice is still hidden. Please try again.",
        'השמירה לא הצליחה. המלצות מהסוג הזה עדיין מוסתרות. כדאי לנסות שוב.',
        'No se pudo guardar. Este tipo de consejo sigue oculto. Inténtalo de nuevo.',
      ],
    };
    for (const [key, [e, h, s]] of Object.entries(approved)) {
      expect([key, (en as Record<string, string>)[key], (he as Record<string, string>)[key], (es as Record<string, string>)[key]]).toEqual([key, e, h, s]);
    }
  });
});
